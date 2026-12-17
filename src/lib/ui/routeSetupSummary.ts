/**
 * #1517 (UX-09) — the route setup in words. The dialog's closed "Scenery and
 * sound" group shows `sceneryAndSoundLine` (FR4); the Row screen shows
 * `routeSetupSummary` under the route badges (FR2); the dialog's primary
 * button reads `primaryActionLabel` (FR1).
 */
import { conditionsLabel, type Conditions } from '../scene/conditions';
import { waterStateLabel, type WaterState } from '../domain/waterState';
import type { SpeedMode } from '../domain/onWaterMode';
import { formatSplit } from '../utils/formatters';
import type { GhostChoice } from './ghostChoice';
import type { RideLoop } from './rideLoop';
import type { RouteDirection } from './routeDirectionStore';

export interface ScenerySetup {
  /** The resolved conditions (what "My clock" decided, when on Auto). */
  conditions: Conditions;
  /** The resolved season. */
  season: string;
  water: WaterState;
  sound: boolean;
  /** Omitted where the boat-speed picker is not offered. */
  speedMode?: SpeedMode | undefined;
}

export interface RouteSetup extends ScenerySetup {
  direction: RouteDirection;
  loop: RideLoop;
  /** A challenge row ignores the loop and rows to the finish. */
  loopLocked: boolean;
  ghosts: readonly GhostChoice[];
}

const SEP = ' · ';

export function sceneryAndSoundLine(s: ScenerySetup): string {
  const water = s.water === 'flat' ? 'flat water' : waterStateLabel(s.water).toLowerCase();
  const look = `${conditionsLabel(s.conditions)}, ${s.season.toLowerCase()}, ${water}`;
  const speed = s.speedMode === undefined ? [] : [s.speedMode === 'erg' ? 'Erg speed' : 'On-water speed'];
  return [look, ...speed, s.sound ? 'Sound on' : 'Sound off'].join(SEP);
}

export function targetPhrase(loop: RideLoop, loopLocked: boolean): string {
  if (!loop.enabled || loopLocked) return 'To the finish';
  const { kind, value } = loop.target;
  switch (kind) {
    case 'free':
      return 'Free row, looping';
    case 'distance':
      return `${(value ?? 0).toLocaleString('en-GB')} m, looping`;
    case 'time':
      return `${Math.round((value ?? 0) / 60)} min, looping`;
    case 'route':
      return 'To the finish, looping';
  }
}

const ghostLabel = (g: GhostChoice): string =>
  g.kind === 'pace' ? `pace boat ${formatSplit(g.paceSPer500)}` : 'your best';

export function ghostsPhrase(ghosts: readonly GhostChoice[]): string {
  const first = ghosts[0];
  if (!first || first.kind === 'none') return 'No ghosts';
  return `${ghosts.length} ghost${ghosts.length === 1 ? '' : 's'}: ${ghostLabel(first)}`;
}

export function routeSetupSummary(s: RouteSetup): string {
  return [
    s.direction === 'reverse' ? 'Reverse' : 'Forward',
    targetPhrase(s.loop, s.loopLocked),
    ghostsPhrase(s.ghosts),
    sceneryAndSoundLine(s),
  ].join(SEP);
}

/** FR1 — "Start row" starts the row; "Use this route" only picks it. */
export function primaryActionLabel(p: { machineConnected: boolean; alongside: string | null }): string {
  if (p.machineConnected) return p.alongside === null ? '▶ Start row' : `▶ Start alongside ${p.alongside}`;
  return p.alongside === null ? 'Use this route' : `Use this route alongside ${p.alongside}`;
}
