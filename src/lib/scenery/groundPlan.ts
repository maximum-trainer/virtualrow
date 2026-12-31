/**
 * `house-grounds`, `mapped-ways`, `field-trails` — how the ground between the
 * river and the houses is used.
 *
 * Houses stood in open grass, which they never do: there is a terrace at the
 * wall, a way to the door, a drive with a car on it, a lane the drives come
 * off, a car park beside a block. And people wear the grass: a trodden line
 * along a park's bank, a spur down to an angler's spot. The rules, in order:
 *
 * - **Every building stands on something.** A home gets a planted bed and a
 *   terrace round it, deeper to the water; a block or a shop gets paving; a
 *   works gets asphalt.
 * - **Every building can be reached.** A drive runs to the nearest mapped
 *   street or path that no other house stands in the way of. Homes the map
 *   gives no street share a lane laid behind them, on the side away from the
 *   water; a home by itself has a gravel drive leading inland.
 * - **Big buildings have somewhere to park**, more often than not: rows of
 *   bays on a free side, off the bank.
 * - **Mapped ways lie where the map has them**, moved off the drawn water.
 * - **A trail is worn only where people walk and no path was built**: parks,
 *   verges, meadows and woods with a natural bank, not past a garden, not in
 *   a reed bed, not where a mapped path already runs along.
 *
 * Each rule has a module under `ground/`; they work on one {@link GroundSite},
 * in the order below, for each looks at what the ones before it laid.
 * Pure, in scene metres (x, z), the same for a course every time.
 */
import type { Steps } from '../utils/steps';
import { layCarParks } from './ground/carParks';
import { layFieldTrails } from './ground/fieldTrails';
import { layHouseGrounds } from './ground/houseGrounds';
import { layMappedWays } from './ground/mappedWays';
import { grown } from './ground/geometry';
import { groundSite, type GroundSite } from './ground/site';
import type { GroundHouse, GroundPlan, GroundPlanInput } from './ground/types';
import type { LevelGround } from './gradedGround';
import { furnishWays } from './ground/wayFurniture';

/** `terrain-ways` — the level ground round a house reaches this far from its walls, metres: what is laid round it, as `standingGround` has it. */
const YARD_M: Record<GroundHouse['use'], number> = { home: 1.4, block: 3.4, works: 5, other: 2 };

/** What the ground is worked level for: the ways, and the yard round each house with its terrace. */
const levelFor = ({ input, patches, inYard, decks }: GroundSite): LevelGround => ({
  ways: patches.filter((p) => p.kind !== 'trail' && p.kind !== 'bed' && !inYard.has(p)),
  yards: input.houses.map((h) => {
    const deck = decks.get(h);
    return { x: h.x, z: h.z, house: h, boxes: [grown(h, YARD_M[h.use]), ...(deck ? [grown(deck, 0.4)] : [])] };
  }),
});

/** The plan in stages, so a caller can lay each in a task of its own (`layout-steps`). */
export function* groundPlanSteps(input: GroundPlanInput): Steps<GroundPlan> {
  const { options } = input;
  if (input.course.length < 2 || !(input.lengthM > 0)) return { patches: [], props: [], level: { ways: [], yards: [] }, yards: new Map() };
  const site = groundSite(input);
  if (options.ways) {
    layMappedWays(site);
    yield;
  }
  if (options.grounds) {
    yield* layHouseGrounds(site);
    yield;
  }
  layCarParks(site);
  if (options.trails) {
    layFieldTrails(site);
    yield;
  }
  if (options.furniture === true) furnishWays(site);
  return { patches: site.patches, props: site.props, yards: site.inYard, level: levelFor(site) };
}
