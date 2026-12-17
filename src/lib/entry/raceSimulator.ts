/**
 * #1414 (RR-17) — start and end a race on the local simulator from the 🐛
 * panel: the shared race store is pointed at a browser-side races API and
 * room (`localRaceRoom`), a race is made on the chosen route with the bots
 * entered, and the rower at the keyboard joins as host. Ending it points the
 * store back at the Worker. The 🐛 panel's simulator is behind `DEBUG_TOOLS`
 * (FR4); #1516 (UX-08, D1 agreed) ships the same room in production for the
 * Race page's "Practice race" (`startPracticeRace`).
 */
import { DEBUG_TOOLS } from '../deployEnv';
import { createLocalRaceWorld, simulatedBots, type LocalRaceWorld, type SimulatedRaceSettings } from '../adapters/localRaceRoom';
import type { RaceStore } from '../ui/raceStore.svelte';
import { serverRaceDeps } from '../ui/sharedRaceStore';
import { practiceSettings, type PracticeInput } from '../ui/practiceRace';

let world: LocalRaceWorld | null = null;

/** Make and join a simulated race; resolves with its id, or null when it could not be made. */
export async function startSimulatedRace(
  store: RaceStore,
  settings: SimulatedRaceSettings,
  route: { readonly id: string; readonly name: string },
): Promise<string | null> {
  if (!DEBUG_TOOLS) return null;
  return startLocalRace(store, settings, route);
}

/**
 * #1516 (UX-08) — a practice race for anyone, guests included: five bots on
 * the local room, the rower as host. Never listed, never sent to the Worker,
 * so never in My races, rankings or records (FR3).
 */
export function startPracticeRace(
  store: RaceStore,
  input: PracticeInput,
  route: { readonly id: string; readonly name: string },
): Promise<string | null> {
  return startLocalRace(store, practiceSettings(input), route);
}

async function startLocalRace(
  store: RaceStore,
  settings: SimulatedRaceSettings,
  route: { readonly id: string; readonly name: string },
): Promise<string | null> {
  world?.stop();
  const next = createLocalRaceWorld({ bots: simulatedBots(settings), youName: 'You' });
  world = next;
  store.useDeps({ api: next.api, connect: next.connect, simulated: true });
  const race = await store.create({
    kind: settings.kind,
    routeId: route.id,
    routeName: route.name,
    distanceM: settings.distanceM,
    handicaps: false,
  });
  if (!race) return null;
  const joined = await store.join({ displayName: 'You' });
  return joined?.id ?? null;
}

/** Stop the bots and give the store back its server. */
export function endSimulatedRace(store: RaceStore): void {
  world?.stop();
  world = null;
  if (store.simulated) store.useDeps(serverRaceDeps());
}
