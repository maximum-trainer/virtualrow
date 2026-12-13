"""#1144 FR5 — bake the Thames source-to-sea journey from open map data.

    pip install pyarrow shapely pyproj networkx
    python3 scripts/bake-thames-journey.py [--release 2026-11-18.0] [--out src/data/journeys/thames.json]

Reads Overture Maps (OpenStreetMap-derived, ODbL) straight from its public S3
bucket with range requests, so it runs from the cloud session (Overpass is
proxy-denied there):

- the river: every `River Thames` river/stream line in base/water, joined into
  a graph and walked by the shortest path from the Thames Head spring to the
  river's last point in the estuary (lock cuts included, as a boat goes);
- locks: base/water + base/infrastructure features named "... Lock" within
  150 m of the line (marina and dock locks dropped);
- bridges: named base/infrastructure bridges whose geometry crosses the line;
- sights: a short authored list of riverside landmarks, positioned from
  Overture places (or a fixed coordinate where Overture has no good match).

Each landmark carries its distance along the line. Distances are haversine
metres along the simplified line, the same measure the app uses.
"""
from __future__ import annotations

import argparse
import json
import math
import warnings

import networkx as nx
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pf
from pyproj import Transformer
from shapely import wkb
from shapely.geometry import LineString, Point
from shapely.ops import transform

warnings.filterwarnings("ignore", category=DeprecationWarning)

BBOX = (-2.1, 51.38, 0.75, 51.85)  # lon/lat window holding the whole river
SIMPLIFY_M = 8.0
DOCK_LOCKS = {"Brentford Dock Lock", "Chiswick Quay Lock", "Chelsea Harbour Lock", "St Katharine Docks Lock"}
# Riverside sights a rower would name. (name, Overture place name or None, fallback lat, lng)
SIGHTS = [
    ("Kelmscott Manor", "Kelmscott Manor", 51.6882, -1.6384),
    ("Christ Church, Oxford", None, 51.7500, -1.2560),
    ("Mapledurham House", "Mapledurham House", 51.4848, -1.0355),
    ("Leander Club", "Leander Club", 51.5379, -0.8993),
    ("Cliveden", "Cliveden", 51.5566, -0.6814),
    ("Dorney Lake", "Dorney Lake", 51.4878, -0.6510),
    ("Windsor Castle", "Windsor Castle", 51.4837, -0.6021),
    ("Eton College", None, 51.4917, -0.6094),
    ("Magna Carta Memorial", "Magna Carta Memorial", 51.4445, -0.5660),
    ("Hampton Court Palace", "Hampton Court Palace", 51.4036, -0.3378),
    ("Kew Gardens", "Royal Botanic Gardens, Kew", 51.4787, -0.2956),
    ("Craven Cottage", "Craven Cottage", 51.4748, -0.2214),
    ("Battersea Power Station", None, 51.4818, -0.1446),
    ("Palace of Westminster", "Palace of Westminster", 51.4995, -0.1249),
    ("London Eye", "London Eye", 51.5032, -0.1195),
    ("Tate Modern", "Tate Modern", 51.5076, -0.0994),
    ("Shakespeare's Globe", "Shakespeare's Globe", 51.5081, -0.0970),
    ("HMS Belfast", "HMS Belfast", 51.5066, -0.0815),
    ("Tower of London", "Tower of London", 51.5087, -0.0750),
    ("Cutty Sark", None, 51.4828, -0.0096),
    ("Old Royal Naval College", None, 51.4830, -0.0060),
    ("The O2", None, 51.5030, 0.0032),
    ("Thames Barrier", None, 51.4966, 0.0368),
    ("Tilbury Fort", "Tilbury Fort", 51.4525, 0.3743),
]

to_bng = Transformer.from_crs(4326, 27700, always_xy=True).transform


def hav(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371000.0
    la1, lo1, la2, lo2 = map(math.radians, (a[1], a[0], b[1], b[0]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def read(release: str, path: str, columns: list[str]) -> list[dict]:
    s3 = pf.S3FileSystem(anonymous=True, region="us-west-2")
    d = ds.dataset(f"overturemaps-us-west-2/release/{release}/{path}", filesystem=s3, format="parquet")
    x0, y0, x1, y1 = BBOX
    f = (pc.field(("bbox", "xmin")) < x1) & (pc.field(("bbox", "xmax")) > x0) & (pc.field(("bbox", "ymin")) < y1) & (pc.field(("bbox", "ymax")) > y0)
    return d.to_table(filter=f, columns=columns).to_pylist()


def name(r: dict) -> str:
    return (r.get("names") or {}).get("primary") or ""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--release", default="2026-11-18.0")
    ap.add_argument("--out", default="src/data/journeys/thames.json")
    args = ap.parse_args()

    water = read(args.release, "theme=base/type=water", ["names", "subtype", "geometry"])
    infra = read(args.release, "theme=base/type=infrastructure", ["names", "subtype", "class", "geometry"])
    places = read(args.release, "theme=places/type=place", ["names", "confidence", "geometry"])

    spring = next(wkb.loads(r["geometry"]).centroid for r in water if name(r) == "Thames Head" and r["subtype"] == "spring")
    g = nx.Graph()
    key = lambda c: (round(c[0], 7), round(c[1], 7))  # noqa: E731
    for r in water:
        if name(r) != "River Thames" or r["subtype"] not in ("river", "stream"):
            continue
        geom = wkb.loads(r["geometry"])
        for part in getattr(geom, "geoms", [geom]):
            if part.geom_type != "LineString":
                continue
            cs = list(part.coords)
            for a, b in zip(cs, cs[1:]):
                g.add_edge(key(a), key(b), w=hav(a, b))
    src = min(g.nodes, key=lambda n: hav(n, (spring.x, spring.y)))
    dst = max(g.nodes, key=lambda n: n[0])
    path = nx.shortest_path(g, src, dst, weight="w")

    # Simplify in metres (British National Grid), keep lon/lat for the app.
    line_bng_full = transform(to_bng, LineString(path))
    simple_bng = line_bng_full.simplify(SIMPLIFY_M, preserve_topology=False)
    inv = Transformer.from_crs(27700, 4326, always_xy=True).transform
    coords = [inv(x, y) for x, y in simple_bng.coords]
    cum = [0.0]
    for a, b in zip(coords, coords[1:]):
        cum.append(cum[-1] + hav(a, b))
    line_bng = LineString([to_bng(*c) for c in coords])
    seg_bng = [line_bng.project(Point(c)) for c in line_bng.coords]

    def along(geom_bng) -> float:
        """Haversine metres along the line at the point nearest `geom_bng`."""
        d = line_bng.project(geom_bng.centroid if geom_bng.geom_type != "Point" else geom_bng)
        i = max(0, min(len(seg_bng) - 2, next((k for k in range(1, len(seg_bng)) if seg_bng[k] >= d), len(seg_bng) - 1) - 1))
        span = seg_bng[i + 1] - seg_bng[i]
        f = 0.0 if span <= 0 else (d - seg_bng[i]) / span
        return cum[i] + f * (cum[i + 1] - cum[i])

    landmarks: list[dict] = []

    def add(kind: str, label: str, geom_ll) -> None:
        p = geom_ll.centroid if geom_ll.geom_type != "Point" else geom_ll
        landmarks.append({"name": label, "kind": kind, "metres": round(along(transform(to_bng, geom_ll))), "lat": round(p.y, 6), "lng": round(p.x, 6)})

    seen: set[str] = set()
    for r in water + infra:
        n = name(r)
        if not (n.endswith(" Lock") or n.endswith(" Locks")) or n in DOCK_LOCKS or "Milepost" in n:
            continue
        canon = n.replace("'", "").replace(".", "").replace("St John", "St John").lower()
        if canon in seen:
            continue
        geom = wkb.loads(r["geometry"])
        if transform(to_bng, geom).distance(line_bng) > 150:
            continue
        seen.add(canon)
        add("lock", n, geom)

    bridges: list[tuple[float, str, object]] = []
    for r in infra:
        n = name(r)
        if r["subtype"] != "bridge" or "Bridge" not in n:
            continue
        geom = wkb.loads(r["geometry"])
        gb = transform(to_bng, geom)
        if gb.geom_type.endswith("LineString") and gb.crosses(line_bng) or gb.geom_type.endswith("Polygon") and gb.intersects(line_bng):
            bridges.append((along(gb), n, geom))
    bridges.sort(key=lambda b: b[0])
    kept: list[tuple[float, str, object]] = []
    for b in bridges:
        if any(k[1] == b[1] and abs(k[0] - b[0]) < 500 for k in kept):
            continue
        kept.append(b)
    for _, n, geom in kept:
        add("bridge", n, geom)

    by_name: dict[str, tuple[float, object]] = {}
    for r in places:
        n = name(r)
        if any(s[1] == n for s in SIGHTS):
            c = r.get("confidence") or 0.0
            if n not in by_name or c > by_name[n][0]:
                by_name[n] = (c, wkb.loads(r["geometry"]))
    for label, overture, lat, lng in SIGHTS:
        geom = by_name.get(overture, (0, None))[1] if overture else None
        if geom is None or transform(to_bng, geom).distance(transform(to_bng, Point(lng, lat))) > 1000:
            geom = Point(lng, lat)
        add("sight", label, geom)

    landmarks.sort(key=lambda l: (l["metres"], l["kind"]))
    out = {
        "id": "thames-source-to-sea",
        "name": "The Thames, source to sea",
        "source": f"Overture Maps {args.release} (OpenStreetMap contributors, ODbL)",
        "start": "Thames Head",
        "end": "Southend",
        "totalMetres": round(cum[-1]),
        "line": [[round(x, 6), round(y, 6)] for x, y in coords],
        "landmarks": landmarks,
    }
    with open(args.out, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    print(f"{args.out}: {len(coords)} points, {cum[-1] / 1000:.1f} km, {len(landmarks)} landmarks "
          f"({sum(l['kind'] == 'lock' for l in landmarks)} locks, {sum(l['kind'] == 'bridge' for l in landmarks)} bridges)")


if __name__ == "__main__":
    main()
