// #1422 (RR-24) FR1 / FR6 — the HUD's presence mark and the published row state.
import { describe, expect, it } from 'vitest';
import { presenceMark } from '../lib/ui/presenceMark';
import { presenceRowState } from '../lib/domain/presenceWire';

describe('presenceMark (#1422 FR1)', () => {
  it('shows nothing with the setting off', () => {
    expect(presenceMark('off', 3)).toBeNull();
  });

  it('reads Live with the count, Reconnecting..., and Route full', () => {
    expect(presenceMark('live', 0)?.text).toBe('Live');
    expect(presenceMark('live', 2)?.text).toBe('Live · 3 on route');
    expect(presenceMark('reconnecting', 2)?.text).toBe('Reconnecting...');
    expect(presenceMark('full', 0)?.text).toBe('Route full (20 rowing)');
    expect(presenceMark('replaced', 0)?.text).toBe('Rowing on another device');
    expect(presenceMark('signed-out', 0)?.tone).toBe('blocked');
  });
});

describe('presenceMark — no Live mark on the demo row', () => {
  it('drops the Live mark on a demo row, with or without others on the route', () => {
    expect(presenceMark('live', 0, { demo: true })).toBeNull();
    expect(presenceMark('live', 2, { demo: true })).toBeNull();
  });

  it('keeps the Live mark on a real row', () => {
    expect(presenceMark('live', 2, { demo: false })?.text).toBe('Live · 3 on route');
  });

  it('keeps the other notices on a demo row', () => {
    expect(presenceMark('reconnecting', 0, { demo: true })?.text).toBe('Reconnecting...');
    expect(presenceMark('full', 0, { demo: true })?.tone).toBe('blocked');
  });
});

describe('presenceMark — #438 AC7 offline indicator', () => {
  it('lets the rower dismiss the offline (reconnecting) mark, and only that one', () => {
    expect(presenceMark('reconnecting', 0)?.dismissible).toBe(true);
    for (const s of ['live', 'connecting', 'full', 'replaced', 'signed-out'] as const) {
      expect(presenceMark(s, 0)?.dismissible ?? false).toBe(false);
    }
  });
});

describe('presenceRowState (#1422 FR6)', () => {
  it('finished wins, then paused, then held at the start', () => {
    expect(presenceRowState({ finished: true, paused: true, held: true })).toBe('finished');
    expect(presenceRowState({ finished: false, paused: true, held: true })).toBe('paused');
    expect(presenceRowState({ finished: false, paused: false, held: true })).toBe('waiting');
    expect(presenceRowState({ finished: false, paused: false, held: false })).toBe('rowing');
  });
});
