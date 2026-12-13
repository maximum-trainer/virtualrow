# PM5 session recordings (#1124, RV-05)

Raw PM5 BLE notifications captured off a real Concept2 PM5, plus the monitor's own end-of-row summary. The `replaySession` harness in `src/__tests__/__helpers__/pm5Replay.ts` feeds them through `pm5-base.js` → `WorkoutService` → `WorkoutProgressController` → `fitEncoderService` so a unit test can check the app agrees with the monitor.

A `golden-*.json` next to each recording carries the expectations derived from the PM5's own end-of-row display: total metres, erg time, average pace, each interval's time and pace, drag factor. The golden is what the test compares against — never the recording itself.

## Fixture format

```jsonc
{
  "label": "2x500m-60s-rest-230tail",   // short, used as routeId in startSession
  "description": "...",
  "recordedAt": "2026-12-09T20:00:00Z",
  "synthetic": true,                     // true = hand-authored, false = real
  "summary": {
    "totalDistance": 1230,               // metres, from the PM5 end-of-row screen
    "totalErgTime": 226,                 // seconds moving (rest excluded)
    "averagePace500": 91.87,             // s per 500 m
    "intervals": [
      { "distance": 500, "time": 90, "pace": 90 },
      { "distance": 500, "time": 90, "pace": 90 },
      { "distance": 230, "time": 46, "pace": 100 }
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
  `0x0035` stroke-data, `0x0036` additional-stroke-data, `0x0039` end-of-workout-summary.
- `hex` — payload bytes, lowercase hex, no separators, no `0x` prefix. The harness decodes them with the real `pm5-base.js` extractor for that characteristic.

## Recording a real session

The synthetic file in this folder is a placeholder. The test is only meaningful against a real capture. The step-by-step runbook lives on issue #1124; the short version:

1. Serve the recorder: `npx vite tools/pm5-recorder --port 5174`, open `http://localhost:5174` in Chrome (Web Bluetooth needs `localhost` or `https://`).
2. On the PM5, set up **Variable Intervals**: 500 m with 1:00 rest, 500 m with the shortest rest the monitor allows, 230 m. A programmed workout stops counting when its last interval ends, so the 230 m tail has to be its own interval.
3. Click **Connect PM5** *before* you start rowing, so the opening frames carry `distance = 0` (`WorkoutService` takes the first distance it sees as its offset).
4. Row the workout, then click **Stop and download** while the PM5 shows the end-of-row screen. Save as `recorded-2x500-60rest-230tail.json` in this folder.
5. Copy the PM5's end-of-row numbers into `golden-2x500-60rest-230tail.json` (`session` block) and the recording's `summary` block.
6. `npx vitest run pm5ReplaySession`. The harness prefers `recorded-*` over `synthetic-*` automatically.

The recorder subscribes to `0x0031`, `0x0032`, `0x0033`, `0x0035`, `0x0036` and `0x0039` and records each notification's bytes with its `performance.now()` offset.
