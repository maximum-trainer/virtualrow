# On-water mode (#1145, RV-26)

Route config → **Boat speed** chooses how fast the scull moves:

- **Erg** (default): the boat moves at your PM5 pace, as before.
- **On-water**: the boat moves at an estimate of single-scull speed on water.
  The HUD shows an "On-water estimate · N% of erg speed" chip.

The maintainer's decision (12-12): on-water mode only, for the single scull (1x). No crew
boats, no other classes.

## The estimate

`src/lib/domain/onWaterMode.ts` holds the model:

- **Class factor**, default `SINGLE_SCULL_FACTOR = 0.86`: the men's single
  world best (6:30.74, 2017) against the 2,000 m erg world record (5:35.8,
  2018), as speeds. It is an elite ratio; club scullers are usually slower on
  water, so the rower can set 60–100 % in Route config.
- **Headwind**: the Water setting's headwind (#1146 FR5,
  `onWaterSpeedFactor`) slows the boat further. A flat day has none.
- `onWaterShare(ergSpeed, factor, headwind)` is the share of erg speed the boat
  moves at. `OnWaterOdometer` integrates it, so a change of pace or setting
  mid-row never makes the boat jump.

Ghosts race on the same terms: a pace ghost or a recorded ghost is scaled by
the same share (`src/lib/scene/onWaterGhost.ts`), so the gap stays fair.

## What does not change

Logged metres, the session summary, FIT files, intervals.icu uploads and
personal bests all stay on the erg's own metres. On-water mode only changes
what the scene draws and the ghost race.

Settings are stored in `localStorage` as `virtualrow:speed-mode` and
`virtualrow:on-water-factor`.
