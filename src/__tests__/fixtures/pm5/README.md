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

The synthetic file in this folder is a placeholder. The test is only meaningful against a real capture.

On a machine that can talk to the PM5 over Web Bluetooth (Chrome on Windows / macOS / Linux):

1. Open `tools/pm5-recorder/index.html` (served via `npx http-server tools/pm5-recorder` or any static host — Web Bluetooth needs `https://` or `http://localhost`).
2. Click **Connect PM5** and pick the ergometer.
3. Set up a 2 × 500 m workout with a 60 s rest on the PM5 and start rowing when prompted.
4. Row the piece. Row an extra ~230 m after the planned finish so the tail is captured.
5. Click **Stop and download** when the PM5 shows the end-of-row screen. Save the JSON as `recorded-2x500-60rest-230tail.json` in this folder.
6. Copy the PM5's own numbers off the end-of-row screen into `golden-2x500-60rest-230tail.json` (`summary` block + `session` block).
7. Delete the synthetic pair.
8. Re-run `npx vitest run pm5ReplaySession` — it should pass.

The recorder subscribes to every rowing characteristic the harness understands and records each notification's bytes with its `performance.now()` offset, so the resulting file replays cycle-accurate through the pipeline.

**Record from before the row starts.** `WorkoutService` captures the first distance it sees as its PM5 offset and subtracts it from every later reading (the PM5 never resets to zero). Click **Connect PM5** on the recorder *before* you start rowing so the opening frames carry `distance = 0`; otherwise the replayed distance comes out short by whatever the PM5 was showing at connect time.
