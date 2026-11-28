#!/usr/bin/env python3
"""
#893 FR1 - bake the Hosek-Wilkie sky model's RGB coefficients by sun elevation.

The model (Hosek & Wilkie, SIGGRAPH 2012; sample implementation 1.4a,
3-clause BSD, Charles University in Prague) describes sky radiance with nine
coefficients and an overall radiance per colour channel, which depend on the
sun's elevation, the turbidity and the ground albedo. This script evaluates
the reference `ArHosekSkyModel_CookConfiguration` /
`ArHosekSkyModel_CookRadianceConfiguration` for the RGB dataset at fixed
turbidity and albedo over sun elevations 0..90 degrees, and writes the table
the engine interpolates at runtime (`plan/skyModel.ts`), plus reference
radiances at eight (sun, view) pairs for the unit test (AC2).

Usage (build time, not run by CI):
    python3 scripts/bake_sky_model.py <path to ArHosekSkyModelData_RGB.h>

The header comes from the authors' archive
(HosekWilkie_SkylightModel_C_Source.1.4a.zip) and is not committed.
"""
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TABLE_OUT = ROOT / "src/lib/renderer/plan/skyModelTable.json"
REFERENCE_OUT = ROOT / "src/lib/renderer/plan/__tests__/skyModelReference.json"

TURBIDITY = 3.0
ALBEDO = 0.1
ELEVATION_STEP_DEG = 2
ELEVATIONS = list(range(0, 91, ELEVATION_STEP_DEG))

# (sun elevation, view zenith theta, angle between view and sun gamma), degrees.
REFERENCE_PAIRS = [
    (60, 0, 30),
    (60, 80, 20),
    (60, 85, 150),
    (30, 45, 45),
    (30, 88, 5),
    (10, 70, 90),
    (5, 89, 2),
    (3, 60, 120),
]


def arrays(header: str) -> dict:
    out = {}
    for m in re.finditer(r"double\s+(datasetRGB(?:Rad)?\d)\[\]\s*=\s*\{(.*?)\};", header, re.S):
        body = re.sub(r"//[^\n]*", "", m.group(2))
        out[m.group(1)] = [float(v) for v in re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", body)]
    return out


def bezier(elev_matrix, offset, stride, s):
    return (
        (1 - s) ** 5 * elev_matrix[offset]
        + 5 * (1 - s) ** 4 * s * elev_matrix[offset + stride]
        + 10 * (1 - s) ** 3 * s**2 * elev_matrix[offset + 2 * stride]
        + 10 * (1 - s) ** 2 * s**3 * elev_matrix[offset + 3 * stride]
        + 5 * (1 - s) * s**4 * elev_matrix[offset + 4 * stride]
        + s**5 * elev_matrix[offset + 5 * stride]
    )


def cook(dataset, turbidity, albedo, elevation, width):
    """Both reference cook functions: `width` 9 for the configuration, 1 for the radiance."""
    t = int(turbidity)
    rem = turbidity - t
    s = (elevation / (math.pi / 2)) ** (1 / 3)
    block = width * 6
    out = [0.0] * width
    parts = [
        (block * (t - 1), (1 - albedo) * (1 - rem)),
        (block * 10 + block * (t - 1), albedo * (1 - rem)),
    ]
    if t != 10:
        parts += [(block * t, (1 - albedo) * rem), (block * 10 + block * t, albedo * rem)]
    for base, weight in parts:
        for i in range(width):
            out[i] += weight * bezier(dataset, base + i, width, s)
    return out


def radiance_internal(config, theta, gamma):
    exp_m = math.exp(config[4] * gamma)
    ray_m = math.cos(gamma) ** 2
    mie_m = (1 + math.cos(gamma) ** 2) / (1 + config[8] ** 2 - 2 * config[8] * math.cos(gamma)) ** 1.5
    zenith = math.sqrt(math.cos(theta))
    return (1 + config[0] * math.exp(config[1] / (math.cos(theta) + 0.01))) * (
        config[2] + config[3] * exp_m + config[5] * ray_m + config[6] * mie_m + config[7] * zenith
    )


def main() -> None:
    data = arrays(Path(sys.argv[1]).read_text())
    channels = [(data[f"datasetRGB{c}"], data[f"datasetRGBRad{c}"]) for c in (1, 2, 3)]

    def state(elevation_rad):
        return [
            cook(config_set, TURBIDITY, ALBEDO, elevation_rad, 9) + cook(rad_set, TURBIDITY, ALBEDO, elevation_rad, 1)
            for config_set, rad_set in channels
        ]

    table = [state(math.radians(e)) for e in ELEVATIONS]
    TABLE_OUT.write_text(
        json.dumps(
            {
                "source": "Hosek & Wilkie 2012, sample implementation 1.4a (3-clause BSD), RGB dataset",
                "turbidity": TURBIDITY,
                "albedo": ALBEDO,
                "elevationStepDeg": ELEVATION_STEP_DEG,
                "layout": "[elevation][channel r,g,b][A..I, radiance]",
                "table": [[[round(v, 7) for v in ch] for ch in row] for row in table],
            },
            indent=1,
        )
        + "\n"
    )

    reference = []
    for sun_el, theta, gamma in REFERENCE_PAIRS:
        st = state(math.radians(sun_el))
        rgb = [radiance_internal(ch[:9], math.radians(theta), math.radians(gamma)) * ch[9] for ch in st]
        reference.append({"sunElevationDeg": sun_el, "thetaDeg": theta, "gammaDeg": gamma, "rgb": rgb})
    REFERENCE_OUT.write_text(json.dumps(reference, indent=1) + "\n")
    print(f"wrote {TABLE_OUT.relative_to(ROOT)} ({len(table)} elevations) and {REFERENCE_OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
