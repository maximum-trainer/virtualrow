// #1424 (RR-26) FR3 — the simulator bots' scripts.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { botStateAt, defaultBots, type BotScript } from '../lib/domain/presenceBots';

const bot = (over: Partial<BotScript> = {}): BotScript => ({
  name: 'Bot 1',
  startM: 100,
  speedMps: 4,
  strokeRate: 24,
  direction: 'up',
  ...over,
});

describe('botStateAt (#1424 FR3)', () => {
  it('rows at its speed from its start, up or down the route', () => {
    expect(botStateAt(bot(), 10)).toMatchObject({ distanceM: 140, speedMps: 4, strokeRate: 24, silent: false });
    expect(botStateAt(bot({ direction: 'down' }), 10).distanceM).toBe(60);
  });

  it('stops at its stop mark and sits easy', () => {
    expect(botStateAt(bot({ stopAtM: 120 }), 10)).toMatchObject({ distanceM: 120, speedMps: 0, strokeRate: 0 });
  });

  it('stops at the end of the route unless it turns', () => {
    expect(botStateAt(bot({ routeLengthM: 120 }), 10)).toMatchObject({ distanceM: 120, speedMps: 0 });
    expect(botStateAt(bot({ direction: 'down' }), 60)).toMatchObject({ distanceM: 0, speedMps: 0 });
    expect(botStateAt(bot({ routeLengthM: 120, turnAtEnd: true }), 10)).toMatchObject({
      distanceM: 100,
      direction: 'down',
      speedMps: 4,
    });
  });

  it('goes silent for its window, and leaves for good', () => {
    const b = bot({ silentAtS: 5, silentForS: 3, leaveAtS: 20 });
    expect(botStateAt(b, 4).silent).toBe(false);
    expect(botStateAt(b, 6).silent).toBe(true);
    expect(botStateAt(b, 9).silent).toBe(false);
    expect(botStateAt(b, 21)).toMatchObject({ silent: true, gone: true });
  });

  it('law: a turning bot stays on the route', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 2_000, noNaN: true }),
        fc.double({ min: 0.1, max: 6, noNaN: true }),
        fc.double({ min: 0, max: 3_600, noNaN: true }),
        fc.constantFrom<'up' | 'down'>('up', 'down'),
        (start, speed, t, direction) => {
          const s = botStateAt(bot({ startM: start, speedMps: speed, direction, turnAtEnd: true, routeLengthM: 2_000 }), t);
          expect(s.distanceM).toBeGreaterThanOrEqual(0);
          expect(s.distanceM).toBeLessThanOrEqual(2_000 + 1e-6);
        },
      ),
    );
  });

  it('default bots spread round the rower with names', () => {
    const bots = defaultBots(3, 200, 4, 26, 20);
    expect(bots.map((b) => b.startM)).toEqual([180, 200, 220]);
    expect(bots.map((b) => b.name)).toEqual(['Bot 1', 'Bot 2', 'Bot 3']);
    expect(defaultBots(1, 5, 4, 26, 20)[0]?.startM).toBe(5);
  });
});
