# Progress: PBs, training calendar and the Thames journey (#1144)

The **Progress** page (`/progress`, in the nav and linked from Profile) brings together:

- **Personal bests** for the standard pieces: 100 m, 500 m, 1k, 2k, 5k, 6k, 10k, half marathon, 30 min and 60 min. A PB can be the best stretch inside a longer row, such as the fastest 2k within a 5k. `src/lib/domain/bestEfforts.ts` finds it exactly from the row's 1 Hz stream (distance against time, linear between samples). PBs live in localStorage under `virtualrow:progress:<athlete>`, next to the row summaries. A browser with no record rebuilds it from the saved rows, and signing out clears it.
- **A PB toast and a stage toast** on the end-of-row summary. These appear for saved, non-demo rows. Each PB shows the value it beat.
- **The training calendar** reads intervals.icu (maintainer, 12-12: "Training calendar is stored in intervals.icu"). `src/lib/adapters/intervalsIcuCalendarService.ts` fetches the athlete's rowing activities and planned rowing workouts for the month through the CORS proxy.
  - Saved rows that never reached intervals.icu are added, drawn dashed.
  - Planned workouts are shown in italics and never counted.
  - Weekly totals use ISO weeks (Monday start, `src/lib/domain/trainingCalendar.ts`).
  - If intervals.icu can't be reached, the page shows this device's rows.
- **The history list** of saved rows, with a badge for each PB a row set when it was rowed.
- **The Thames journey**, source to sea. It fills with the rower's lifetime metres from saved rows, and a new stage opens every 50 km. Unlocks are the stages only and never gate the catalogue (maintainer, 12-12).

Only rows saved in VirtualRow count toward PBs and the journey (maintainer, 12-12). Rankings (FR4) are split out to #1337.

## The Thames line

`src/data/journeys/thames.json` is baked by `scripts/bake-thames-journey.py` from [Overture Maps](https://overturemaps.org/), which is OpenStreetMap data under ODbL. The script reads Overture's public S3 bucket with range requests, so it runs from the cloud session.

```bash
pip install pyarrow shapely pyproj networkx
python3 scripts/bake-thames-journey.py --release 2026-11-18.0
```

What the bake does:

- **The river:** joins every `River Thames` river or stream line into a graph and walks the shortest path from the Thames Head spring to the river's last point in the estuary. Lock cuts are included, as a boat would go. The line is simplified to 8 m. It measures about 338 km.
- **Locks:** features named "… Lock" within 150 m of the line. Marina and dock locks are left out.
- **Bridges:** named bridges whose geometry crosses the line.
- **Sights:** a short authored list of riverside landmarks (Windsor Castle, Hampton Court, the Palace of Westminster, the Thames Barrier and so on). Each is placed from Overture places, or from a fixed coordinate where Overture has no good match.

Every landmark carries its haversine distance along the line, which is the same measure the app uses. Stages are named after the landmark nearest each 50 km point. The journey ships as its own chunk (about 20 KB gzipped) and loads the first time the Progress page or an end-of-row unlock check needs it.
