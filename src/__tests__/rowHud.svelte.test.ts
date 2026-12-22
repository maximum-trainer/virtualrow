import { render, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import RowHud from '../lib/ui/RowHud.svelte';
import type { FullscreenControl } from '../lib/ui/fullscreenControl';
import { CameraViewStore, CAMERA_VIEW_STORAGE_KEY } from '../lib/ui/cameraView.svelte';
import { StrokeLog } from '../lib/domain/strokeLog';
import { ReadingNormaliser } from '../lib/domain/rowReading';
import { STROKE_PANEL_KEY } from '../lib/adapters/strokePanelPreferenceStore';

const fullscreen = (over: Partial<FullscreenControl> = {}): FullscreenControl => ({
  active: false,
  toggle: vi.fn(),
  supported: true,
  ...over,
});

/** The props the HUD needs, with live numbers unless a test overrides them. */
function props(over: Record<string, unknown> = {}) {
  return {
    paceSecondsPer500: 120,
    strokeRate: 28,
    power: 187,
    heartRate: 150,
    distanceMeters: 1234.6,
    elapsedMs: 65_000,
    paused: false,
    onPause: vi.fn(),
    onResume: vi.fn(),
    onReset: vi.fn(),
    onEnd: vi.fn(),
    fullscreen: fullscreen(),
    ghost: null,
    ...over,
  };
}

function setViewport(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

// #542 P1 workout view: RowHud ported to Svelte, DOM/classes/copy verbatim.
describe('RowHud.svelte', () => {
  beforeEach(() => {
    setViewport(1280);
  });

  // #1631 FR1/AC1 — the bottom tile strip is gone; the numbers head the strokes overlay.
  it('renders no bottom tile strip, only the Pause / End bar', () => {
    const { container } = render(RowHud, props());
    expect(container.querySelector('.activity-stats-grid')).toBeNull();
    expect(container.querySelector('.activity-stat-card')).toBeNull();
    expect(container.querySelector('.row-hud-strip .btn-end-workout')).not.toBeNull();
  });

  it('heads the strokes overlay with the numbers (#1631 FR2)', () => {
    const { getByTestId } = render(RowHud, props());
    expect(getByTestId('stroke-panel').contains(getByTestId('stroke-panel-headline'))).toBe(true);
  });

  it('shows all six stat tiles on a wide stage', () => {
    setViewport(1280);
    const { container } = render(RowHud, props());
    const labels = [...container.querySelectorAll('.stroke-headline-label')].map((n) => n.textContent);
    expect(labels).toEqual(['Split (/500m)', 'SPM', 'Power (W)', 'Heart Rate (bpm)', 'Meters', 'Time']);
  });

  it('shows the phone four and the elapsed time on a phone-width stage', () => {
    setViewport(390);
    const { container } = render(RowHud, props());
    const labels = [...container.querySelectorAll('.stroke-headline-label')].map((n) => n.textContent);
    // #1251 FR4 — short labels on a phone so none wraps inside a word. #1631 FR2 — time always.
    expect(labels).toEqual(['Time', 'Split (/500m)', 'SPM', 'HR (bpm)', 'Meters']);
  });

  // #1251 D1 — the rower picks the phone tiles, so the grid is told how many
  // it holds and lays 1-4 out without a gap.
  it('tells the grid how many tiles it holds', () => {
    setViewport(390);
    const { container } = render(RowHud, props({ layout: { wide: null, narrow: ['split', 'spm', 'hr'] } }));
    // Time and distance join the picked three (#1631 FR2).
    expect(container.querySelector('.stroke-headline')?.getAttribute('data-count')).toBe('5');
  });

  it('formats each live number for its tile', () => {
    const { container } = render(RowHud, props());
    const values = [...container.querySelectorAll('.stroke-headline-value')].map((n) => n.textContent);
    // split 2:00, spm 28, power 187, hr 150, distance rounds 1234.6 -> 1235, time 1:05
    expect(values).toEqual(['2:00', '28', '187', '150', '1235', '1:05']);
  });

  it('renders placeholders for missing readings before the first stroke', () => {
    const { container } = render(
      RowHud,
      props({ paceSecondsPer500: null, strokeRate: null, power: null, heartRate: null }),
    );
    const values = [...container.querySelectorAll('.stroke-headline-value')].map((n) => n.textContent);
    expect(values[0]).toBe('--:--'); // split
    expect(values[1]).toBe('--'); // spm
    expect(values[2]).toBe('--'); // power
    // #1631 FR2 — no heart-rate tile until a heart rate arrives.
    expect(container.querySelector('[data-metric="hr"]')).toBeNull();
    expect(values.slice(3)).toEqual(['1235', '1:05']);
  });

  // #1631 FR2 / AC3 — goal numbers appear on a goal they apply to.
  it('adds meters remaining and projected finish on a distance goal', () => {
    const { container } = render(RowHud, { props: props({ target: { kind: 'distance', metres: 2000 } }) });
    expect(container.querySelector('[data-metric="distanceRemaining"] .stroke-headline-value')?.textContent).toBe('765');
    expect(container.querySelector('[data-metric="projectedFinish"] .stroke-headline-value')?.textContent).not.toBe('--');
    expect(container.querySelector('[data-metric="timeRemaining"]')).toBeNull();
  });

  it('adds time remaining on a time goal', () => {
    const { container } = render(RowHud, { props: props({ target: { kind: 'time', ms: 20 * 60_000 } }) });
    expect(container.querySelector('[data-metric="timeRemaining"] .stroke-headline-value')?.textContent).toBe('18:55');
    expect(container.querySelector('[data-metric="distanceRemaining"]')).toBeNull();
  });

  it('shows no goal numbers on a free row', () => {
    const { container } = render(RowHud, props());
    for (const m of ['distanceRemaining', 'timeRemaining', 'projectedFinish']) {
      expect(container.querySelector(`[data-metric="${m}"]`)).toBeNull();
    }
  });

  // #1610 FR2 — the heart-rate tile names its training zone and colours by it.
  it('labels the heart-rate tile with its zone and colour band', () => {
    const { container } = render(RowHud, props({ hrZone: { zone: 2, label: 'Z2', of: 5 } }));
    expect(container.querySelector('[data-testid="hr-zone"]')?.textContent?.trim()).toBe('Z2');
    expect(container.querySelector('[data-zone-band]')?.getAttribute('data-zone-band')).toBe('2');
  });

  it('puts the top zone in the top colour band whatever the zone count', () => {
    const { container } = render(RowHud, props({ hrZone: { zone: 7, label: 'Z7', of: 7 } }));
    expect(container.querySelector('[data-zone-band]')?.getAttribute('data-zone-band')).toBe('5');
  });

  it('shows no zone without zones', () => {
    const { container } = render(RowHud, props({ hrZone: null }));
    expect(container.querySelector('[data-testid="hr-zone"]')).toBeNull();
    expect(container.querySelector('[data-zone-band]')).toBeNull();
  });

  it('swaps Pause for Resume when paused and reports each control', async () => {
    const onPause = vi.fn();
    const onResume = vi.fn();
    const onReset = vi.fn();
    const onEnd = vi.fn();

    const running = render(RowHud, props({ paused: false, onPause, onResume, onReset, onEnd }));
    const control = running.container.querySelector('.btn-activity-control') as HTMLButtonElement;
    expect(control.textContent?.trim()).toBe('⏸ Pause');
    await fireEvent.click(control);
    expect(onPause).toHaveBeenCalledOnce();

    // #1608 FR2 — Reset left the live bar.
    expect(running.queryByText(/Reset/)).toBeNull();
    await fireEvent.click(running.container.querySelector('.btn-end-workout') as HTMLButtonElement);
    expect(onEnd).toHaveBeenCalledOnce();

    const paused = render(RowHud, props({ paused: true, onResume }));
    const resume = paused.container.querySelector('.btn-activity-control') as HTMLButtonElement;
    expect(resume.textContent?.trim()).toBe('▶ Resume');
    await fireEvent.click(resume);
    expect(onResume).toHaveBeenCalledOnce();
  });

  it('labels the fullscreen button for each state and toggles it', async () => {
    const toggle = vi.fn();
    const inactive = render(RowHud, props({ fullscreen: fullscreen({ active: false, toggle }) }));
    const button = inactive.container.querySelector('.btn-hud-fullscreen') as HTMLButtonElement;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Fill the screen with the row');
    await fireEvent.click(button);
    expect(toggle).toHaveBeenCalledOnce();

    const active = render(RowHud, props({ fullscreen: fullscreen({ active: true }) }));
    const pressed = active.container.querySelector('.btn-hud-fullscreen') as HTMLButtonElement;
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    expect(pressed.getAttribute('aria-label')).toBe('Leave fullscreen');
  });

  it('toggles fullscreen on the F shortcut, but not while typing', () => {
    const toggle = vi.fn();
    render(RowHud, props({ fullscreen: fullscreen({ toggle }) }));

    // A real keydown targets an element and bubbles up to the window listener.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    expect(toggle).toHaveBeenCalledOnce();

    // A modifier means a browser shortcut, not ours.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    expect(toggle).toHaveBeenCalledOnce();

    // Inside a field the key types an f; the shortcut stands down.
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    expect(toggle).toHaveBeenCalledOnce();
    input.remove();
  });

  it('hides the ghost gap when rowing alone or before the row starts', () => {
    const alone = render(RowHud, props({ ghost: null }));
    expect(alone.container.querySelector('.row-hud-gap')).toBeNull();

    const onLine = render(RowHud, props({ ghost: { gapMeters: null, label: 'your best' } }));
    expect(onLine.container.querySelector('.row-hud-gap')).toBeNull();
  });

  it('reads the gap with its lead in the sign and the data attribute', () => {
    const ahead = render(RowHud, props({ ghost: { gapMeters: 12, label: 'your best' } }));
    const aheadGap = ahead.container.querySelector('.row-hud-gap') as HTMLElement;
    expect(aheadGap.getAttribute('data-lead')).toBe('ahead');
    expect(aheadGap.querySelector('.row-hud-gap-value')?.textContent).toBe('+12 m');
    expect(aheadGap.querySelector('.row-hud-gap-label')?.textContent).toBe('on your best');

    const behind = render(RowHud, props({ ghost: { gapMeters: -8, label: '5:00 pace' } }));
    const behindGap = behind.container.querySelector('.row-hud-gap') as HTMLElement;
    expect(behindGap.getAttribute('data-lead')).toBe('behind');
    expect(behindGap.querySelector('.row-hud-gap-value')?.textContent).toBe('−8 m');

    const level = render(RowHud, props({ ghost: { gapMeters: 0.4, label: 'your best' } }));
    const levelGap = level.container.querySelector('.row-hud-gap') as HTMLElement;
    expect(levelGap.getAttribute('data-lead')).toBe('level');
    expect(levelGap.querySelector('.row-hud-gap-value')?.textContent).toBe('level');
  });

  // #815 — the on-screen camera-angle button (D1a corner, D2a click cycles,
  // D3b icon + view name with the V hint, D4a same button on touch).
  describe('camera-angle button (#815)', () => {
    beforeEach(() => {
      localStorage.removeItem(CAMERA_VIEW_STORAGE_KEY);
    });

    const cameraButton = (container: HTMLElement) =>
      container.querySelector('.row-hud-actions .btn-hud-camera') as HTMLButtonElement | null;

    it('sits in the corner beside fullscreen, naming the view and the V key', () => {
      const camera = new CameraViewStore();
      const { container } = render(RowHud, props({ camera }));
      const button = cameraButton(container);
      expect(button).not.toBeNull();
      expect(button!.textContent).toContain('Chase');
      expect(button!.getAttribute('aria-label')).toBe('Camera: chase (press V to cycle)');
      expect(button!.title).toBe('Camera: chase (V)');
      expect(button!.tabIndex).not.toBe(-1);
    });

    it('cycles the store on click, and remembers the view', async () => {
      const camera = new CameraViewStore();
      const { container } = render(RowHud, props({ camera }));
      await fireEvent.click(cameraButton(container)!);
      expect(camera.view).toBe('side');
      expect(cameraButton(container)!.textContent).toContain('Side');
      expect(localStorage.getItem(CAMERA_VIEW_STORAGE_KEY)).toBe('side');
    });

    it('follows the V key, since both drive the same store', async () => {
      const camera = new CameraViewStore();
      const unbind = camera.bindKeyboard();
      const { container } = render(RowHud, props({ camera }));
      await fireEvent.keyDown(window, { key: 'v' });
      expect(cameraButton(container)!.getAttribute('aria-label')).toBe('Camera: side (press V to cycle)');
      await fireEvent.click(cameraButton(container)!);
      await fireEvent.keyDown(window, { key: 'V' });
      // side → bow (click) → stern (V), the rower-facing view added 11 Dec.
      expect(cameraButton(container)!.textContent).toContain('Stern');
      unbind();
    });

    it('is absent when no camera is passed', () => {
      const { container } = render(RowHud, props());
      expect(cameraButton(container)).toBeNull();
    });
  });
});


describe('RowHud on-water chip (#1145)', () => {
  it('sits in the corner-actions row in On-water mode, so the buttons never cover it', () => {
    const { container } = render(RowHud, props({ onWaterShare: 0.86 }));
    const chip = container.querySelector('[data-testid="on-water-chip"]');
    expect(chip?.parentElement?.classList.contains('row-hud-actions')).toBe(true);
    expect(chip?.textContent).toContain('86%');
  });

  it('shows no chip in Erg mode', () => {
    const { container } = render(RowHud, props());
    expect(container.querySelector('[data-testid="on-water-chip"]')).toBeNull();
  });

  it('#1422 (RR-24) FR1: shows the presence mark, and nothing with the setting off', () => {
    const off = render(RowHud, props());
    expect(off.container.querySelector('[data-testid="row-hud-presence"]')).toBeNull();
    off.unmount();
    const live = render(RowHud, props({ presence: { tone: 'live', text: 'Live · 3 on route' } }));
    const mark = live.container.querySelector('[data-testid="row-hud-presence"]');
    expect(mark?.textContent?.trim()).toBe('Live · 3 on route');
    expect(mark?.getAttribute('data-tone')).toBe('live');
  });

  // #438 AC7 — with the Worker unreachable the row goes on; one offline mark
  // says so, and the rower can put it away.
  it('#438 AC7: one dismissible offline mark that stays away while still offline, and comes back after', async () => {
    const offline = { tone: 'pending' as const, text: 'Reconnecting...', dismissible: true };
    const hud = render(RowHud, props({ presence: offline }));
    expect(hud.container.querySelectorAll('[data-testid="row-hud-presence"]')).toHaveLength(1);
    const dismiss = hud.getByTestId('row-hud-presence-dismiss');
    await fireEvent.click(dismiss);
    expect(hud.queryByTestId('row-hud-presence')).toBeNull();
    // Still offline on the next update: stays dismissed.
    await hud.rerender(props({ presence: { ...offline } }));
    expect(hud.queryByTestId('row-hud-presence')).toBeNull();
    // Back online, then offline again: a new mark.
    await hud.rerender(props({ presence: { tone: 'live', text: 'Live' } }));
    expect(hud.getByTestId('row-hud-presence').textContent?.trim()).toBe('Live');
    expect(hud.queryByTestId('row-hud-presence-dismiss')).toBeNull();
    await hud.rerender(props({ presence: offline }));
    expect(hud.getByTestId('row-hud-presence')).toBeTruthy();
  });

  // #1420 (RR-22) — the "On this route" tile sits in the HUD.
  it('shows the on-route tile and a join note when other rowers are here', () => {
    const row = { playerId: 'p1', name: 'Sam W', routeM: 10, aheadM: 35, opposite: false, splitSPer500: 120, strokeRate: 24, closing: null, stale: false };
    const { getByTestId } = render(RowHud, props({ liveRowers: [row], liveRowerNote: 'Sam W joined, 35 m ahead' }));
    expect(getByTestId('live-rowers-tile').textContent).toContain('On this route: 1');
    expect(getByTestId('live-rowers-note').textContent).toContain('Sam W joined');
  });

  // Laptop run 15 Dec 2026: the mark and the tile overlapped on the workout bar.
  it('puts the presence mark and the on-route tile in one row', () => {
    const row = { playerId: 'p1', name: 'Sam W', routeM: 10, aheadM: 35, opposite: false, splitSPer500: 120, strokeRate: 24, closing: null, stale: false };
    const { getByTestId } = render(RowHud, props({ presence: { tone: 'live', text: 'Live · 1 on route' }, liveRowers: [row] }));
    const shared = getByTestId('row-hud-presence-row');
    expect(shared.contains(getByTestId('row-hud-presence'))).toBe(true);
    expect(shared.contains(getByTestId('live-rowers-tile'))).toBe(true);
  });

  it('shows no on-route tile without other rowers', () => {
    const { queryByTestId } = render(RowHud, props());
    expect(queryByTestId('live-rowers-tile')).toBeNull();
  });

  // #1425 (RR-27) FR4 — the pinned rower stays on the HUD.
  it('shows the pinned rower and passes the pin control through', async () => {
    const row = { playerId: 'p1', name: 'Sam W', routeM: 10, aheadM: 35, opposite: false, splitSPer500: 120, strokeRate: 24, closing: null, stale: false };
    const onPinRower = vi.fn();
    const { getByTestId } = render(RowHud, props({ liveRowers: [row], pinnedRowerId: 'p1', onPinRower }));
    expect(getByTestId('live-rowers-pinned').textContent).toContain('Sam W');
    await fireEvent.click(getByTestId('live-rowers-tile'));
    await fireEvent.click(getByTestId('live-rowers-pin'));
    expect(onPinRower).toHaveBeenCalledWith(null);
  });
});

// #1513 UX-05 — the HUD in a race.
describe('RowHud.svelte in a race (#1513)', () => {
  beforeEach(() => setViewport(1280));

  it('shows To the line in place of Meters, and race time in the Time tile (FR2, FR3)', () => {
    const { container } = render(RowHud, props({ race: { toTheLineMetres: 312.4, raceElapsedMs: 42_000 } }));
    const tile = (label: string) =>
      [...container.querySelectorAll('.stroke-headline-item')].find((c) => c.querySelector('.stroke-headline-label')?.textContent === label);
    expect(tile('To the line')?.querySelector('.stroke-headline-value')?.textContent).toBe('312');
    expect(tile('Meters')).toBeUndefined();
    expect(tile('Time')?.querySelector('.stroke-headline-value')?.textContent).toBe('0:42');
  });

  it('hides Pause and Reset while the controls are locked (FR4)', () => {
    const { container, queryByText } = render(RowHud, props({ controlsLocked: true }));
    expect(queryByText(/Pause/)).toBeNull();
    expect(queryByText(/Reset/)).toBeNull();
    expect(container.querySelector('.btn-end-workout')).not.toBeNull();
  });

  it('asks before End Workout leaves the race, and ends only on Leave (FR4)', async () => {
    const onEnd = vi.fn();
    const { container, getByRole, getByText, queryByTestId } = render(
      RowHud,
      props({ onEnd, endConfirm: 'Leave the race? You will be marked DNF.' }),
    );
    await fireEvent.click(container.querySelector('.btn-end-workout') as HTMLElement);
    expect(onEnd).not.toHaveBeenCalled();
    expect(getByText('Leave the race? You will be marked DNF.')).toBeTruthy();
    await fireEvent.click(getByRole('button', { name: 'Keep racing' }));
    expect(queryByTestId('row-hud-end-confirm')).toBeNull();
    await fireEvent.click(container.querySelector('.btn-end-workout') as HTMLElement);
    await fireEvent.click(getByRole('button', { name: 'Leave the race' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe('RowHud — leaving the row screen mid-row (#1514 UX-06 FR5)', () => {
  it('asks "End your row?" with Save, Discard and Keep rowing', async () => {
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    const onStay = vi.fn();
    const { getByRole, getByTestId, container } = render(RowHud, props({ leaveConfirm: { onSave, onDiscard, onStay } }));
    expect(getByTestId('row-hud-leave-confirm').textContent).toContain('End your row?');
    expect(container.querySelector('.btn-end-workout')).toBeNull();
    await fireEvent.click(getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledOnce();
    await fireEvent.click(getByRole('button', { name: 'Discard' }));
    expect(onDiscard).toHaveBeenCalledOnce();
    await fireEvent.click(getByRole('button', { name: 'Keep rowing' }));
    expect(onStay).toHaveBeenCalledOnce();
  });
});

describe('RowHud — the Immersive row view (#1605)', () => {
  beforeEach(() => {
    setViewport(1280);
    vi.useFakeTimers();
  });

  it('Classic (immersive off) never fades and draws as before', async () => {
    const { container } = render(RowHud, props());
    const hud = container.querySelector('.row-hud')!;
    expect(hud.classList.contains('row-hud--immersive')).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hud.classList.contains('row-hud--idle')).toBe(false);
    vi.useRealTimers();
  });

  it('FR4: fades the buttons after 4 s idle; any input or focus brings them back', async () => {
    const { container } = render(RowHud, props({ immersive: true }));
    const hud = container.querySelector('.row-hud')!;
    expect(hud.classList.contains('row-hud--immersive')).toBe(true);
    await vi.advanceTimersByTimeAsync(3_900);
    expect(hud.classList.contains('row-hud--idle')).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(hud.classList.contains('row-hud--idle')).toBe(true);
    await fireEvent.pointerMove(window);
    expect(hud.classList.contains('row-hud--idle')).toBe(false);
    await vi.advanceTimersByTimeAsync(4_100);
    expect(hud.classList.contains('row-hud--idle')).toBe(true);
    await fireEvent.focusIn(container.querySelector('.btn-end-workout')!);
    expect(hud.classList.contains('row-hud--idle')).toBe(false);
    vi.useRealTimers();
  });

  it('FR4: nothing fades while the leave confirm is open', async () => {
    const leaveConfirm = { onSave: vi.fn(), onDiscard: vi.fn(), onStay: vi.fn() };
    const { container } = render(RowHud, props({ immersive: true, leaveConfirm }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(container.querySelector('.row-hud')!.classList.contains('row-hud--idle')).toBe(false);
    vi.useRealTimers();
  });

  it('FR5: the tiles stay DOM text', () => {
    const { container } = render(RowHud, props({ immersive: true }));
    const values = [...container.querySelectorAll('.stroke-headline-value')].map((n) => n.textContent);
    expect(values).toContain('2:00');
    vi.useRealTimers();
  });
});

/** jsdom has no PointerEvent: a pointerdown that carries its pointer type. */
const pointerDown = (el: Element, pointerType: string): void => {
  const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  el.dispatchEvent(event);
};

describe('RowHud — a tap on a faded button (#1605 FR4)', () => {
  beforeEach(() => {
    setViewport(1280);
    vi.useFakeTimers();
  });

  it('a finger on a faded button only wakes the controls; the next tap presses it', async () => {
    const onPause = vi.fn();
    const { container } = render(RowHud, props({ immersive: true, onPause }));
    const hud = container.querySelector('.row-hud')!;
    await vi.advanceTimersByTimeAsync(4_100);
    expect(hud.classList.contains('row-hud--idle')).toBe(true);
    const pause = container.querySelector<HTMLButtonElement>('.activity-controls .btn-activity-control')!;
    pointerDown(pause, 'touch');
    await fireEvent.click(pause);
    expect(onPause).not.toHaveBeenCalled();
    expect(hud.classList.contains('row-hud--idle')).toBe(false);
    pointerDown(pause, 'touch');
    await fireEvent.click(pause);
    expect(onPause).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('a mouse click presses the button (the mouse woke the controls getting there)', async () => {
    const onPause = vi.fn();
    const { container } = render(RowHud, props({ immersive: true, onPause }));
    await vi.advanceTimersByTimeAsync(4_100);
    const pause = container.querySelector<HTMLButtonElement>('.activity-controls .btn-activity-control')!;
    pointerDown(pause, 'mouse');
    await fireEvent.click(pause);
    expect(onPause).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('RowHud — the split tile\'s gap to the pace target (#1606)', () => {
  beforeEach(() => setViewport(1280));

  it('shows the gap under the split, in words, with the full sentence for a screen reader', () => {
    const { container } = render(RowHud, props({ paceGap: { kind: 'faster', seconds: 4, text: '4.0 s faster', label: '4.0 seconds faster than the target pace' } }));
    const split = container.querySelector('[data-metric="split"]')!;
    const gap = split.querySelector('[data-testid="split-target-gap"]')!;
    expect(gap.getAttribute('data-gap')).toBe('faster');
    expect(gap.textContent).toContain('4.0 s faster');
    expect(gap.querySelector('.sr-only')!.textContent).toBe('4.0 seconds faster than the target pace');
    // Only the split carries it.
    expect(container.querySelectorAll('[data-testid="split-target-gap"]')).toHaveLength(1);
  });

  it('FR3: no target, no line', () => {
    const { container } = render(RowHud, props());
    expect(container.querySelector('[data-testid="split-target-gap"]')).toBeNull();
  });
});

describe('RowHud stroke panel (#1607 FR4)', () => {
  beforeEach(() => {
    localStorage.clear();
    setViewport(1280);
  });

  const log = () => {
    const l = new StrokeLog();
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
    l.push(n.next({ elapsedTime: 2, distance: 10, strokeCount: 1, pace: 120, power: 200 }));
    return l;
  };

  // #1631 FR3 / AC2 — no Strokes button, no close: the overlay is up all row.
  it('has no Strokes button, and the overlay is up from the start', () => {
    const { queryByTestId, getByTestId } = render(RowHud, props({ strokeLog: new StrokeLog(), strokeVersion: 0 }));
    expect(queryByTestId('stroke-panel-toggle')).toBeNull();
    expect(getByTestId('stroke-panel')).toBeTruthy();
    expect(getByTestId('stroke-panel').textContent).toContain('Row a stroke to fill the panel.');
    expect(getByTestId('stroke-panel-headline')).toBeTruthy();
  });

  it('ignores a stored closed panel from before #1631', () => {
    localStorage.setItem(STROKE_PANEL_KEY, JSON.stringify({ open: false }));
    const { getByTestId } = render(RowHud, props({ strokeLog: log(), strokeVersion: 1 }));
    expect(getByTestId('stroke-panel')).toBeTruthy();
  });

  it('FR7: never shows the small force-curve panel beside the overlay', () => {
    const { queryByTestId } = render(RowHud, props({ strokeLog: log(), strokeVersion: 1, forceCurve: [0, 100, 0] }));
    expect(queryByTestId('force-curve-panel')).toBeNull();
  });
});

describe('RowHud pause card (#1608)', () => {
  const summary = {
    distanceM: 1234.4,
    durationS: 300,
    averagePace: 121.5,
    averagePower: 190,
    averageSpm: 26,
    strokes: 130,
    averageHr: 141,
  };

  it('AC2: no single tap on the live HUD resets the row', async () => {
    const onReset = vi.fn();
    const { container } = render(RowHud, props({ onReset }));
    for (const button of Array.from(container.querySelectorAll('button'))) await fireEvent.click(button);
    expect(onReset).not.toHaveBeenCalled();
  });

  it('FR1: pausing shows the card with the row so far', () => {
    const { getByTestId } = render(RowHud, props({ paused: true, pauseSummary: summary }));
    const card = getByTestId('pause-card');
    expect(card.getAttribute('role')).toBe('dialog');
    expect(getByTestId('pause-card-figures').textContent).toContain('1234 m');
    expect(getByTestId('pause-card-figures').textContent).toContain('2:01.5');
    expect(document.activeElement).toBe(getByTestId('pause-card-resume'));
  });

  it('shows no card while running, or where the race hides Pause (FR4)', () => {
    expect(render(RowHud, props({ paused: false, pauseSummary: summary })).queryByTestId('pause-card')).toBeNull();
    expect(render(RowHud, props({ paused: true, controlsLocked: true, pauseSummary: summary })).queryByTestId('pause-card')).toBeNull();
  });

  it('End workout on the card still asks first in a race (#1513)', async () => {
    const onEnd = vi.fn();
    const { getByTestId, queryByTestId } = render(RowHud, props({ paused: true, pauseSummary: summary, onEnd, endConfirm: 'Leave the race?' }));
    await fireEvent.click(getByTestId('pause-card-end'));
    expect(onEnd).not.toHaveBeenCalled();
    expect(getByTestId('row-hud-end-confirm')).toBeTruthy();
    expect(queryByTestId('pause-card')).toBeNull();
  });
});

describe('RowHud camera nudges (#1609 FR2)', () => {
  beforeEach(() => localStorage.clear());

  it('offers closer, further, orbit and, once nudged, reset beside the view chip', async () => {
    setViewport(1280);
    const camera = new CameraViewStore();
    const { getByLabelText, queryByTestId } = render(RowHud, props({ camera }));
    expect(queryByTestId('camera-nudge-reset')).toBeNull();
    await fireEvent.click(getByLabelText('Camera closer (=)'));
    await fireEvent.click(getByLabelText('Turn the camera left ([)'));
    expect(camera.nudge).toEqual({ distance: 0.9, orbitDeg: 10 });
    await fireEvent.click(queryByTestId('camera-nudge-reset')!);
    expect(camera.nudge).toEqual({ distance: 1, orbitDeg: 0 });
  });

  it('has no orbit on bow and no nudges in the cockpit (FR5)', () => {
    setViewport(1280);
    const bow = new CameraViewStore();
    bow.set('bow');
    const a = render(RowHud, props({ camera: bow }));
    expect(a.container.querySelector('[aria-label="Turn the camera left ([)"]')).toBeNull();
    expect(a.container.querySelector('[aria-label="Camera closer (=)"]')).not.toBeNull();
    const cockpit = new CameraViewStore();
    cockpit.set('cockpit');
    const b = render(RowHud, props({ camera: cockpit }));
    expect(b.container.querySelector('[data-testid="camera-nudges"]')).toBeNull();
  });
});
