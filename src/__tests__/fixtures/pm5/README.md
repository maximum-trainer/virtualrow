# PM5 session recordings (#1124, RV-05)

Raw PM5 BLE notifications captured off a real Concept2 PM5, plus the monitor's own end-of-row summary. The `replaySession` harness in `src/__tests__/__helpers__/pm5Replay.ts` feeds them through `pm5-base.js` → `WorkoutService` → `WorkoutProgressController` → `fitEncoderService` so a unit test can check the app agrees with the monitor.

A `golden-*.json` next to each recording carries the expectations derived from the PM5's own end-of-row display: total metres, erg time, average pace, each interval's time and pace, drag factor. The golden is what the test compares against — never the recording itself.

## Fixture format

```jsonc
{
  "label": "2x500m-60s-rest-230tail",   // short, used as routeId in startSession
  "description": "...",
  "recordedAt": "2026-12-13T08:00:00Z",
  "summary": {
    "totalDistance": 1230,               // work metres, from the PM5 / Logbook
    "totalErgTime": 351.7,               // work seconds (rest excluded)
    "averagePace500": 142.9,             // s per 500 m
    "intervals": [
      { "distance": 500, "time": 150.3, "pace": 150.3 },
      { "distance": 500, "time": 133.3, "pace": 133.3 },
      { "distance": 230, "time": 68.1, "pace": 148.0 }
    ]
  },
  "frames": [
    { "t": 2,    "char": "0x0031", "hex": "c80000..." },
    { "t": 2.05, "char": "0x0032", "hex": "..." }
  ]
}
```

- `t` — seconds from the start of the recording to when the notification arrived.
- `char` — the PM5 rowing-service characteristic UUID, or its `0x00XX` short code:
  `0x0031` general-status, `0x0032` additional-status, `0x0033` additional-status2,
  `0x0035` stroke-data, `0x0036` additional-stroke-data, `0x0039` end-of-workout-summary,
  and since #1714 `0x0037` split-data, `0x0038` additional-split-data, `0x003A` and `0x003C`
  the rest of the end-of-workout summary.
- `hex` — payload bytes, lowercase hex, no separators, no `0x` prefix. The harness decodes them with the real `pm5-base.js` extractor for that characteristic.

## Recording a real session

`recorded-2x500-60rest-230tail.json` is the maintainer's real row of 2026-12-13 (drag factor 97). To record another, the step-by-step runbook lives on issue #1124; the short version:

1. Serve the recorder: `npx vite tools/pm5-recorder --port 5174`, open `http://localhost:5174` in Chrome (Web Bluetooth needs `localhost` or `https://`).
2. On the PM5, set up **Variable Intervals**: 500 m with 1:00 rest, 500 m with the shortest rest the monitor allows, 230 m. A programmed workout stops counting when its last interval ends, so the 230 m tail has to be its own interval.
3. Click **Connect PM5** *before* you start rowing, so the opening frames carry `distance = 0` (`WorkoutService` takes the first distance it sees as its offset).
4. Row the workout, then click **Stop and download** while the PM5 shows the end-of-row screen. Save as `recorded-2x500-60rest-230tail.json` in this folder.
5. Copy the PM5's end-of-row numbers into `golden-2x500-60rest-230tail.json` (`session` block) and the recording's `summary` block.
6. `npx vitest run pm5ReplaySession`.

The recorder subscribes to `0x0031`, `0x0032`, `0x0033`, `0x0035`, `0x0036`, `0x0039`, since #1137 the force curves `0x003D` and `0x0043`, and since #1714 the split records `0x0037` / `0x0038` and summaries `0x003A` / `0x003C`, and records each notification's bytes with its `performance.now()` offset. Leave it running for a minute after the end-of-row screen: the PM5 sends `0x0039` again with the recovery heart rate.

## What the real PM5 does (2026-12-13 capture)

- `0x0031` elapsed time and distance reset to 0 at the start of each interval; `ReadingNormaliser` rebases them so session totals keep rising.
- `0x0031` byte 8 is the workout state: 3 = interval rest. During rest the PM5 keeps counting metres (16 m here) and about 5 s, which it leaves out of its totals. The app does the same: session distance, duration and splits are work only, while the live reading (and so the boat) still follows the rest metres.
- The last work frame of a 500 m interval reads 499.9 m; the next is already rest. A split boundary within 1 m when rest begins closes at the interval end.
- `0x0039` carries the WORK totals: 351.70 s and 1230.0 m here (#1714 re-read it byte by byte; an earlier note said it included rest, which is `0x0031`'s total work distance plus the rest metres, 1,246 m). Its drag factor sets the session's; since #1714 the whole frame goes to `session.deviceSummary`.
- `0x0033` bytes 14-16 carry the PM5's last split time in **0.01 s** (15032 = 150.32 s; the Concept2 spec says 0.1 s, which would make it 25 minutes). Bytes 17-19 are the last split distance, 0 on a distance interval.
- `0x0031` byte 18 is the live drag factor: 0 until the first stroke, then 85-102 stroke by stroke. `0x0032` bytes 11-12 count the rest metres (1-16) and bytes 13-15 the rest time left in 0.01 s (6000 → 0).

## Playwright variant

`playwright/tests/pm5-replay.spec.ts` sends the same recording through the WebSocket simulator (`pm5-raw` messages, 20x speed) into the running app, so the browser path (mock BLE, `pm5-base`, `Concept2BluetoothService`, `WorkoutService`) is checked against the same golden. It found a bug the Vitest harness could not: the live adapter reuses one mutable `PM5Data`, so the previous reading's `raw` is the current one.

## Force curves (#1137)

`pm5ReplayForceCurve.test.ts` reassembles every `0x003D` curve in any `recorded-*.json` with the app's own decoder and checks each has the PM5's declared point count and a peak within 2% of the stroke's `peakDriveForce` (`0x0035`). It skips until a recording has `0x003D` frames: the 2026-12-13 capture predates the recorder change. Any short row will do (20 strokes is plenty), saved as `recorded-force-curve.json`.
