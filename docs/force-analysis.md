# PM5 force analysis (#1137, #1109)

How VirtualRow reads a Concept2 PM5's force curve, what it measures, where the
data goes and what it costs. Decisions are the maintainer's, 12-12 (issue #1109 D1–D5).

## Where the curve comes from (D1)

In order of preference, per connection:

1. **`0x0043`**: force against handle travel, one point per 3.5/3 inch
   (2.96 cm) on RowErg models B–D. Sent by 2026 firmware just after `0x003D`
   and documented in revision 0.36 of Concept2's PM CSAFE Communication
   Definition.
2. **`0x003D`**: force against time, the documented channel. Each reading
   repeats two or three times and there are zeros at the start. A curve from
   it waits 400 ms for the same stroke on `0x0043`; once a `0x0043` curve has
   arrived, `0x003D` is ignored for the rest of the connection.
3. **By command**: if neither channel has sent a curve for three strokes,
   the app asks the PM5 over CSAFE, as the definition's "Get Force Curve"
   example does. It polls the stroke state until the recovery, then reads
   force-plot blocks of 16 points until one comes back short. These curves
   are force against time.

Both notification channels use one packet scheme. Byte 0 is
`(packets << 4) | points in this packet`, byte 1 is the sequence number, and
the points are uint16, least significant byte first, in pounds-force. Code:
`forceCurveAssembler.ts`, `forceCurveChannels.ts`, `pm5ForceCurveReader.ts`.
Reference: [pm5-force-logger](https://github.com/jonstraveladventures/pm5-force-logger),
which checked the scheme against a real PM5.

If no curve arrives at all, the summary's Force analysis says the force curve
was unavailable on this firmware.

### SmartRow

A WaterRower SmartRow pulley sends its own per-stroke force samples
(`smartRowBluetoothService.ts`, through the vendored Rowing Bridge decoder).
They have no calibrated newton scale, so the row screen draws them as a
relative stroke shape only. They never enter `forceCurves`: the session
summary's Force analysis and the FIT force fields stay empty for a SmartRow row.

## What is measured (FR2)

`curveShape()` in `src/lib/domain/forceCurveMetrics.ts` measures over the
drive (the samples at or above 5 % of the peak). The targets are Valery
Kleshnev's, as pm5-force-logger scores them:

| Measure | What it is | Target |
|---|---|---|
| Peak position | where in the drive force peaks (and in cm, when known) | ≤ 40 %; after 55 % is late |
| Catch gradient | share of the drive before force reaches 70 % of peak | ≤ 17 % |
| Finish plateau | share of the drive after the peak that force stays ≥ 70 % of peak | 28–40 % |
| Rectangle index | average ÷ peak force | 38–64 % |

Kleshnev measured force at the oarlock on the water; the PM5 measures it at
the handle. Treat the bands as guides.

## Where it goes

| Destination | What | Notes |
|---|---|---|
| Session summary (D3) | "Force analysis" accordion: mean curve, peak histogram, the four measures against the targets, notes | Starts collapsed and remembers whether it was last opened. FTMS and SmartRow rows show nothing. |
| FIT file (D2) | Every stroke's curve as RITA standard field 60 (+ axis fields 90–92), and our own `rectangle_index`, `peak_position`, `catch_gradient`, `finish_plateau` (whole %) on the same record | `fitForceCurves.ts`, `fitEncoderService.ts`. intervals.icu keeps the original file. |
| JSON sidecar | Each stroke's curve at the PM5's own point count | Download button in the summary. |
| Concept2 Logbook (D4) | One comment line: stroke count, peak and average force, and the four measures | The results API has no field for force curves or their shape: its `stroke_data` carries time, distance, pace, rate and heart rate only. |

## Recording and size (D5)

Recording is on by default. Settings, "Record force curves", switches it off.
Then no curve is kept with the row (none reaches the summary, the FIT file or
the sidecar), and the PM5 is never asked for a curve by command. The live panel
still shows what the PM5 sends.

What it costs, per stroke:

- **FIT**: 2 bytes a point at the file's point count (at most 127), plus
  8 bytes of axis and shape fields. A 30-minute row at 24 strokes a minute
  (720 strokes) with 40-point curves adds about 63 KB. The worst case, at
  127 points, is about 190 KB.
- **Stored row** (IndexedDB stream): the stroke's own points as numbers,
  about 0.3–1 KB a stroke as JSON, or 0.2–0.7 MB for that 30-minute row.
