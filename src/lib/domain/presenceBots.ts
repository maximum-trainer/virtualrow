// #1424 (RR-26) FR3 — a simulator bot's script, as a pure function of time:
// where it is, how fast, and whether it is sending or has left. The bots
// publish through the real presence path (the local room's sockets), so
// what a tester sees is what a second rower would produce.

export type BotDirection = 'up' | 'down';

export interface BotScript {
  readonly name: string;
  /** Route position at t = 0, m. */
  readonly startM: number;
  readonly speedMps: number;
  readonly strokeRate: number;
  /** `down` rows toward 0 m. Shown on the wire once RR-20 (#1418) adds it. */
  readonly direction: BotDirection;
  /** Stops (speed 0) on reaching this route position. */
  readonly stopAtM?: number;
  /** Goes silent (sends nothing) for `silentForS` from `silentAtS`. */
  readonly silentAtS?: number;
  readonly silentForS?: number;
  /** Closes its socket at this time. */
  readonly leaveAtS?: number;
  /** Turns round at either end of a route this long instead of stopping. */
  readonly turnAtEnd?: boolean;
  readonly routeLengthM?: number;
}

export interface BotState {
  readonly distanceM: number;
  readonly speedMps: number;
  readonly strokeRate: number;
  readonly direction: BotDirection;
  /** Nothing to send this tick (silent or gone). */
  readonly silent: boolean;
  readonly gone: boolean;
}

const reached = (dir: BotDirection, d: number, stopAt: number): boolean => (dir === 'up' ? d >= stopAt : d <= stopAt);

/** Where a bot is `tS` seconds after it started. */
export const botStateAt = (bot: BotScript, tS: number): BotState => {
  const t = Math.max(0, tS);
  const gone = bot.leaveAtS !== undefined && t >= bot.leaveAtS;
  const silent =
    gone ||
    (bot.silentAtS !== undefined && bot.silentForS !== undefined && t >= bot.silentAtS && t < bot.silentAtS + bot.silentForS);
  const sign = bot.direction === 'up' ? 1 : -1;
  const straight = bot.startM + sign * bot.speedMps * t;
  const length = bot.routeLengthM ?? Number.POSITIVE_INFINITY;
  const flip: BotDirection = bot.direction === 'up' ? 'down' : 'up';
  let distanceM = straight;
  let direction = bot.direction;
  let moving = bot.speedMps > 0;
  if (bot.stopAtM !== undefined && reached(bot.direction, straight, bot.stopAtM)) {
    distanceM = bot.stopAtM;
    moving = false;
  } else if (bot.turnAtEnd && Number.isFinite(length) && length > 0) {
    // Fold the straight line back and forth along [0, length].
    const period = 2 * length;
    const folded = ((straight % period) + period) % period;
    const outbound = folded <= length;
    distanceM = outbound ? folded : period - folded;
    direction = outbound ? bot.direction : flip;
  } else if (reached(bot.direction, straight, bot.direction === 'up' ? length : 0)) {
    distanceM = bot.direction === 'up' ? length : 0;
    moving = false;
  }
  return {
    distanceM: Math.max(0, distanceM),
    speedMps: moving ? bot.speedMps : 0,
    strokeRate: moving ? bot.strokeRate : 0,
    direction,
    silent,
    gone,
  };
};

/** Default bots for the simulator: spread round the rower, varied pace. */
export const defaultBots = (
  count: number,
  baseM: number,
  speedMps: number,
  strokeRate: number,
  spreadM: number,
): BotScript[] =>
  Array.from({ length: Math.max(0, count) }, (_, i) => {
    const offset = count > 1 ? spreadM * (i / (count - 1) - 0.5) * 2 : 0;
    return {
      name: `Bot ${i + 1}`,
      startM: Math.max(0, baseM + offset),
      speedMps: speedMps * (1 + 0.04 * (i % 3 - 1)),
      strokeRate,
      direction: 'up',
    };
  });
