#!/usr/bin/env python3
"""Trace sea lines for rownative's coastal out-and-back courses (#1567).

Courses 175/181 (Stonehaven Return) and 176/182 (Catterline Return) carry only
a Start and a Finish gate at the same harbour, so their files describe no path
and the importer refuses them. This traces the line along the Kincardineshire
coast between Stonehaven harbour entrance and Catterline pier from the OSM
coastline already baked into course 178's landscape bundle, and writes
src/lib/adapters/rownativeTracedPaths.json.

Method: a 10 m grid over the coast; land and sea split by the coastline ways;
a least-cost walk over the sea that is free beyond `offset` metres from land
and penalised nearer in; smoothed (moving average) and simplified (6 m RDP).
The outbound leg keeps ~250 m off the headlands, the homebound ~350 m, so the
two legs never lie on top of each other.

    git show origin/landscape-bundles:v1/178.json > /tmp/b178.json
    uv run --with numpy --with scipy --with pillow \
        python scripts/trace-coastal-courses.py /tmp/b178.json
"""
import heapq
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

OUT = Path(__file__).resolve().parent.parent / 'src/lib/adapters/rownativeTracedPaths.json'
# Gate centroids of the point-to-point courses 177/178 (rownative mirror).
STONEHAVEN = (56.959242, -2.199927)
CATTERLINE = (56.894481, -2.215664)
LAT_MIN, LAT_MAX, LON_MIN, LON_MAX = 56.873, 56.976, -2.226, -2.14
RES = 10.0
OUTBOUND_M, HOMEBOUND_M = 250.0, 350.0

LAT0 = (LAT_MIN + LAT_MAX) / 2
KX = 111320 * math.cos(math.radians(LAT0))
KY = 110574


def px(lat, lon):
    return ((lon - LON_MIN) * KX / RES, (LAT_MAX - lat) * KY / RES)


def ll(x, y):
    return (LAT_MAX - y * RES / KY, LON_MIN + x * RES / KX)


def sea_mask(bundle):
    coast = [[(p['lat'], p['lon']) for p in w['geometry']]
             for w in bundle['water'] if w.get('tags', {}).get('natural') == 'coastline']
    w = int((LON_MAX - LON_MIN) * KX / RES)
    h = int((LAT_MAX - LAT_MIN) * KY / RES)
    img = Image.new('L', (w, h), 0)
    draw = ImageDraw.Draw(img)
    for line in coast:
        draw.line([px(*p) for p in line], fill=255, width=3)
    labels, _ = ndimage.label(~(np.array(img) > 0))
    return labels == labels[h // 2, w - 2]  # the component holding the open sea


def walk(sea, dist, a, b, offset):
    h, w = sea.shape
    cost = 1 + 40 * np.clip((offset - dist) / offset, 0, None) ** 2
    best = np.full(sea.shape, np.inf)
    prev = -np.ones(sea.shape, np.int64)
    best[a] = 0
    steps = [(dy, dx, math.hypot(dy, dx)) for dy in range(-2, 3) for dx in range(-2, 3)
             if (dy or dx) and math.gcd(abs(dy), abs(dx)) == 1]
    queue = [(0.0, a)]
    while queue:
        c, (y, x) = heapq.heappop(queue)
        if (y, x) == b:
            break
        if c > best[y, x]:
            continue
        for dy, dx, length in steps:
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and sea[ny, nx]:
                nc = c + length * (cost[y, x] + cost[ny, nx]) / 2
                if nc < best[ny, nx]:
                    best[ny, nx] = nc
                    prev[ny, nx] = y * w + x
                    heapq.heappush(queue, (nc, (ny, nx)))
    out, cur = [], b[0] * w + b[1]
    while cur >= 0:
        out.append((cur % w, cur // w))
        cur = prev[cur // w, cur % w]
    return np.array(out[::-1], float)


def smooth(points, half=9, passes=4):
    for _ in range(passes):
        nxt = points.copy()
        for i in range(1, len(points) - 1):
            nxt[i] = points[max(0, i - half):i + half + 1].mean(0)
        points = nxt
    return points


def rdp(points, eps):
    if len(points) < 3:
        return points
    a, b = points[0], points[-1]
    ab = b - a
    v = points - a
    d = np.abs(ab[0] * v[:, 1] - ab[1] * v[:, 0]) / (math.hypot(*ab) or 1)
    i = int(np.argmax(d))
    if d[i] > eps:
        return np.vstack([rdp(points[:i + 1], eps)[:-1], rdp(points[i:], eps)])
    return np.vstack([a, b])


def leg(sea, dist, offset):
    def snap(lat, lon):
        x, y = px(lat, lon)
        ys, xs = np.nonzero(dist >= 30)
        i = int(np.argmin((xs - x) ** 2 + (ys - y) ** 2))
        return int(ys[i]), int(xs[i])
    line = rdp(smooth(walk(sea, dist, snap(*STONEHAVEN), snap(*CATTERLINE), offset)), 6 / RES)
    return [ll(x, y) for x, y in line]


def main():
    bundle = json.loads(Path(sys.argv[1]).read_text())
    sea = sea_mask(bundle)
    dist = ndimage.distance_transform_edt(sea) * RES
    outbound = leg(sea, dist, OUTBOUND_M)   # Stonehaven -> Catterline, inshore
    homebound = leg(sea, dist, HOMEBOUND_M)  # Stonehaven -> Catterline, offshore
    from_stonehaven = outbound + homebound[::-1][1:]
    from_catterline = outbound[::-1] + homebound[1:]
    as_path = lambda line: [{'lat': round(a, 6), 'lon': round(b, 6)} for a, b in line]
    note = ('Traced by scripts/trace-coastal-courses.py from the OSM coastline (#1567): '
            'out ~250 m off the headlands, back ~350 m, turning at the other harbour.')
    courses = {
        '175': ('Stonehaven Return', 'Catterline pier', from_stonehaven),
        '181': ('CCRC - Stonehaven Return', 'Catterline pier', from_stonehaven),
        '176': ('Catterline Return', 'Stonehaven harbour entrance', from_catterline),
        '182': ('CCRC - Catterline Return', 'Stonehaven harbour entrance', from_catterline),
    }
    data = {cid: {'name': name, 'turn': turn, 'note': note, 'path': as_path(line)}
            for cid, (name, turn, line) in courses.items()}
    OUT.write_text(json.dumps(data, indent=1) + '\n')
    print(f'wrote {OUT}: {len(from_stonehaven)} points per course')


if __name__ == '__main__':
    main()
