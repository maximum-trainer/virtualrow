import { describe, it, expect, vi } from 'vitest';
import { HUD_BOTTOM_STACK_SELECTOR, HUD_OCCLUDER_SELECTOR, LABEL_EXCLUSION_SELECTOR, labelExclusionsFor, observeHudInsets, observeLabelExclusions } from '../lib/ui/hudInsets';

// #733 VP-15 FR1 — the ride view watches the HUD panels over the stage and
// tells the engine which part of the canvas they cover.

const rect = (el: Element, r: { left: number; top: number; right: number; bottom: number }): void => {
  el.getBoundingClientRect = () =>
    ({ ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r }) as DOMRect;
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

describe('observeHudInsets', () => {
  it('reports the insets at once, and again when a panel appears or goes', async () => {
    const stage = document.createElement('div');
    document.body.append(stage);
    rect(stage, { left: 0, top: 0, right: 1280, bottom: 720 });
    const strip = document.createElement('div');
    strip.className = 'row-hud-strip';
    rect(strip, { left: 0, top: 560, right: 1280, bottom: 720 });
    stage.append(strip);

    const seen: number[] = [];
    const stop = observeHudInsets(stage, (i) => seen.push(i.bottom));
    expect(seen).toEqual([160]);

    const block = document.createElement('div');
    block.className = 'workout-block-panel';
    rect(block, { left: 0, top: 420, right: 1280, bottom: 560 });
    stage.append(block);
    await flush();
    expect(seen.at(-1)).toBe(300);

    block.remove();
    await flush();
    expect(seen.at(-1)).toBe(160);

    stop();
    stage.append(block);
    await flush();
    expect(seen.at(-1)).toBe(160);
    stage.remove();
  });

  it('re-measures on window resize and fullscreen changes, and only reports changes', async () => {
    const stage = document.createElement('div');
    document.body.append(stage);
    rect(stage, { left: 0, top: 0, right: 1280, bottom: 720 });
    const strip = document.createElement('div');
    strip.className = 'row-hud-strip';
    rect(strip, { left: 0, top: 560, right: 1280, bottom: 720 });
    stage.append(strip);
    const onChange = vi.fn();
    const stop = observeHudInsets(stage, onChange);
    window.dispatchEvent(new Event('resize'));
    expect(onChange).toHaveBeenCalledTimes(1);
    rect(stage, { left: 0, top: 0, right: 1920, bottom: 1080 });
    rect(strip, { left: 0, top: 900, right: 1920, bottom: 1080 });
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]![0].bottom).toBe(180);
    expect(onChange.mock.calls[1]![1]).toMatchObject({ width: 1920, height: 1080, bottomStack: 180 });
    stop();
    stage.remove();
  });

  // Laptop run 15 Dec 2026: the "Live" mark, the "On this route" tile and the
  // pinned line sat on top of the workout block, hiding its text. They are
  // part of the bottom stack the block sits on, and of the scene's insets.
  it('stacks the workout block on the presence row (#1420, #1422)', () => {
    expect(HUD_BOTTOM_STACK_SELECTOR).toContain('.row-hud-presence-row');
    expect(HUD_OCCLUDER_SELECTOR).toContain('.row-hud-presence-row');
  });

  it('frames the boat clear of the stroke panel, which is not part of the bottom stack (#1607 FR4)', () => {
    expect(HUD_OCCLUDER_SELECTOR).toContain('.row-hud-stroke-panel');
    expect(HUD_BOTTOM_STACK_SELECTOR).not.toContain('.row-hud-stroke-panel');
  });

  // #1631 D4 — on a phone the overlay is a sheet on the Pause / End bar, so
  // the workout block stacks on it; up in the top-left (wider) it does not.
  it('stacks the workout block on the stroke panel only where it is a bottom sheet (#1631)', () => {
    const stage = document.createElement('div');
    document.body.append(stage);
    rect(stage, { left: 0, top: 0, right: 390, bottom: 844 });
    const strip = document.createElement('div');
    strip.className = 'row-hud-strip';
    rect(strip, { left: 0, top: 784, right: 390, bottom: 844 });
    const sheet = document.createElement('div');
    sheet.className = 'row-hud-stroke-panel';
    rect(sheet, { left: 0, top: 664, right: 390, bottom: 784 });
    stage.append(strip, sheet);
    const onChange = vi.fn();
    let stop = observeHudInsets(stage, onChange);
    expect(onChange.mock.calls[0]![1].bottomStack).toBe(180);
    stop();

    rect(sheet, { left: 24, top: 80, right: 384, bottom: 300 });
    onChange.mockClear();
    stop = observeHudInsets(stage, onChange);
    expect(onChange.mock.calls[0]![1].bottomStack).toBe(60);
    expect(onChange.mock.calls[0]![0].top).toBe(300);
    stop();
    stage.remove();
  });

  // #1739 — the workout bar sits on the stage's foot and the stack stands on
  // it: the page pads the HUD up by the bar's height, and lifts the Debug
  // button by how far the stack reaches up the viewport.
  it('reports the workout bar height and the gap below the stage (#1739)', async () => {
    const stage = document.createElement('div');
    document.body.append(stage);
    rect(stage, { left: 0, top: 0, right: 1280, bottom: 700 });
    const strip = document.createElement('div');
    strip.className = 'row-hud-strip';
    rect(strip, { left: 0, top: 596, right: 1280, bottom: 652 });
    stage.append(strip);
    const onChange = vi.fn();
    const stop = observeHudInsets(stage, onChange);
    expect(onChange.mock.calls.at(-1)![1]).toMatchObject({ hub: 0, stageToViewportFoot: window.innerHeight - 700 });

    const hub = document.createElement('div');
    hub.className = 'workout-block-panel';
    rect(hub, { left: 0, top: 652, right: 1280, bottom: 700 });
    stage.append(hub);
    await flush();
    expect(onChange.mock.calls.at(-1)![1]).toMatchObject({ hub: 48, hubReach: 48, bottomStack: 104 });
    expect(onChange.mock.calls.at(-1)![0].bottom).toBe(104);

    // A phone with its strokes sheet at the bottom keeps the bar on top (01-01).
    rect(hub, { left: 0, top: 548, right: 1280, bottom: 596 });
    window.dispatchEvent(new Event('resize'));
    expect(onChange.mock.calls.at(-1)![1]).toMatchObject({ hub: 48, hubReach: 152 });
    stop();
    stage.remove();
  });

  it('watches the panels the issue names', () => {
    for (const cls of ['.row-hud-strip', '.workout-block-panel', '.row-hud-gap', '.row-hud-lap']) {
      expect(HUD_OCCLUDER_SELECTOR).toContain(cls);
    }
  });
});

// #1524 (UX-16) FR1 — the HUD boxes the boat labels keep out of.
describe('labelExclusionsFor', () => {
  const rect = (left: number, top: number, w: number, h: number) =>
    ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  it('names the caption, demo notice, standings and minimap', () => {
    for (const cls of ['place-caption', 'activity-demo-badge', 'race-standings', 'activity-map-overlay'])
      expect(LABEL_EXCLUSION_SELECTOR).toContain(`.${cls}`);
  });

  it('#1582 FR1 also names the race call, the start lights, the start panel (Call the crews back) and race notices', () => {
    for (const cls of ['race-call', 'race-light', 'race-start-panel', 'race-notice'])
      expect(LABEL_EXCLUSION_SELECTOR).toContain(`.${cls}`);
  });

  it('measures them relative to the label container, skipping hidden ones', () => {
    const stage = document.createElement('div');
    stage.className = 'activity-route-stage';
    const container = document.createElement('div');
    const caption = document.createElement('div');
    caption.className = 'place-caption';
    const hidden = document.createElement('p');
    hidden.className = 'activity-demo-badge';
    stage.append(container, caption, hidden);
    document.body.append(stage);
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(10, 20, 1000, 700));
    vi.spyOn(caption, 'getBoundingClientRect').mockReturnValue(rect(410, 84, 200, 48));
    vi.spyOn(hidden, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 0, 0));
    expect(labelExclusionsFor(container)).toEqual([{ left: 400, top: 64, right: 600, bottom: 112 }]);
    stage.remove();
  });
});

// #1582 — a caption that appears while the boats hold still (side camera)
// must move the labels at once, not when the boats next move.
describe('observeLabelExclusions', () => {
  it('calls back when a HUD box mounts or leaves, and not for other changes', async () => {
    const stage = document.createElement('div');
    stage.className = 'activity-route-stage';
    const container = document.createElement('div');
    stage.append(container);
    document.body.append(stage);
    let calls = 0;
    const stop = observeLabelExclusions(container, () => (calls += 1));
    const caption = document.createElement('div');
    caption.className = 'place-caption';
    stage.append(caption);
    await flush();
    expect(calls).toBe(1);
    stage.append(document.createElement('span'));
    await flush();
    expect(calls).toBe(1);
    caption.remove();
    await flush();
    expect(calls).toBe(2);
    stop();
    stage.append(caption);
    await flush();
    expect(calls).toBe(2);
    stage.remove();
  });
});

