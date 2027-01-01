import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import { flushSync } from 'svelte';

import SettingsPanel from '../lib/ui/SettingsPanel.svelte';
import {
  CrashReportsPreferenceStore,
  CRASH_REPORTS_ENABLED_KEY,
} from '../lib/adapters/crashReportsPreferenceStore';
import { PresenceOptInStore, PRESENCE_OPT_IN_KEY } from '../lib/adapters/presenceOptInStore';
import { PresenceNameStore } from '../lib/adapters/presenceNameStore';

/**
 * SettingsPanel renders the Diagnostics opt-out (#473, FR8 / AC8 / AC9).
 * Ported to Svelte for #542 P1.
 */
describe('SettingsPanel (#473)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('does not render when closed', () => {
    const prefs = new CrashReportsPreferenceStore();
    render(SettingsPanel, {
      isOpen: false,
      onClose: () => {},
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: null,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders Diagnostics with the opt-out defaulting to on (D3=b)', () => {
    const prefs = new CrashReportsPreferenceStore();
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: null,
    });
    const toggle = screen.getByLabelText(/send crash reports/i) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
  });

  it('toggles the preference immediately (AC8)', async () => {
    const prefs = new CrashReportsPreferenceStore();
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: null,
    });
    const toggle = screen.getByLabelText(/send crash reports/i) as HTMLInputElement;
    await fireEvent.click(toggle);
    expect(prefs.isEnabled()).toBe(false);
    expect(localStorage.getItem(CRASH_REPORTS_ENABLED_KEY)).toBe('false');
  });

  it('updates when the store changes externally (AC8 live toggle)', () => {
    const prefs = new CrashReportsPreferenceStore();
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: null,
    });
    prefs.setEnabled(false);
    flushSync();
    const toggle = screen.getByLabelText(/send crash reports/i) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
  });

  it("expands \"What's in a report?\" and lists the FR4 fields", async () => {
    const prefs = new CrashReportsPreferenceStore();
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: '12345',
    });
    await fireEvent.click(screen.getByRole('button', { name: /what's in a report/i }));
    expect(screen.getByText(/opaque browser-profile id/i)).toBeTruthy();
    expect(screen.getByText(/build SHA/i)).toBeTruthy();
    expect(screen.getByText(/intervals\.icu athlete id/i)).toBeTruthy();
    expect(screen.getByText(/tokens, email/i)).toBeTruthy();
  });

  it('says "No account identifier" when signed out (D2=b when applicable)', async () => {
    const prefs = new CrashReportsPreferenceStore();
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: null,
    });
    await fireEvent.click(screen.getByRole('button', { name: /what's in a report/i }));
    expect(screen.getByText(/no account identifier/i)).toBeTruthy();
    expect(screen.queryByText(/intervals\.icu athlete id/i)).toBeNull();
  });

  it('calls onClose when the backdrop is clicked', async () => {
    const prefs = new CrashReportsPreferenceStore();
    const onClose = vi.fn();
    const { container } = render(SettingsPanel, {
      isOpen: true,
      onClose,
      crashReportsPreferenceStore: prefs,
      intervalsIcuAthleteId: null,
    });
    const backdrop = container.querySelector('.settings-panel-backdrop') as HTMLElement;
    await fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalled();
  });
});

/**
 * #1138 FR2 — Settings carries a laptop tile picker beside #1251's phone one.
 * On a phone it waits behind a button, so the phone's own picker is the only
 * list of tiles on screen (and MP-7's `value="hr"` box stays unique).
 */
describe('SettingsPanel laptop tiles (#1138 FR2)', () => {
  const originalWidth = window.innerWidth;
  const setWidth = (w: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });

  beforeEach(() => {
    localStorage.clear();
  });

  const renderPanel = () =>
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: new CrashReportsPreferenceStore(),
      intervalsIcuAthleteId: null,
    });

  it('shows both pickers on a laptop-wide screen', () => {
    setWidth(1280);
    try {
      renderPanel();
      expect(screen.getByRole('heading', { name: 'Laptop tiles' })).toBeTruthy();
      expect(screen.getAllByRole('checkbox', { name: 'Avg Split (/500m)' }).length).toBe(2);
    } finally {
      setWidth(originalWidth);
    }
  });

  it('keeps the laptop picker behind a button on a phone', () => {
    setWidth(390);
    try {
      renderPanel();
      expect(screen.getAllByRole('checkbox', { name: 'Avg Split (/500m)' }).length).toBe(1);
      const more = screen.getByRole('button', { name: /laptop tiles/i });
      expect(more.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(more);
      flushSync();
      expect(screen.getAllByRole('checkbox', { name: 'Avg Split (/500m)' }).length).toBe(2);
    } finally {
      setWidth(originalWidth);
    }
  });
});

describe('SettingsPanel force-curve toggle (#1137 FR2)', () => {
  beforeEach(() => localStorage.clear());

  it('offers the phone opt-in, off by default, and saves it', async () => {
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: new CrashReportsPreferenceStore(),
      intervalsIcuAthleteId: null,
    });
    const toggle = screen.getByLabelText(/show the force curve on a phone/i) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await fireEvent.click(toggle);
    flushSync();
    expect(localStorage.getItem('virtualrow:forceCurveOnPhones')).toBe('true');
  });
});

// #1109 D5 — force-curve recording, on by default, switched off in Settings.
describe('SettingsPanel force-curve recording (#1109 D5)', () => {
  beforeEach(() => localStorage.clear());

  it('is on by default and stores the switch', async () => {
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: new CrashReportsPreferenceStore(),
      intervalsIcuAthleteId: null,
    });
    const toggle = screen.getByLabelText(/record force curves/i) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await fireEvent.click(toggle);
    expect(localStorage.getItem('virtualrow:forceCurveCapture')).toBe('false');
  });
});

describe('#1416 (RR-18) FR3 — show me to other rowers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is off by default for a signed-in rower, and says what is shared', () => {
    render(SettingsPanel, { isOpen: true, onClose: () => {}, intervalsIcuAthleteId: 'i123' });
    const toggle = screen.getByLabelText(/show me to other rowers on my route/i) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(false);
    expect(screen.getByText(/position, speed, stroke rate, kit and display name/i)).toBeTruthy();
  });

  it('turns the setting on and off', async () => {
    const store = new PresenceOptInStore();
    render(SettingsPanel, { isOpen: true, onClose: () => {}, intervalsIcuAthleteId: 'i123', presenceOptInStore: store });
    const toggle = screen.getByLabelText(/show me to other rowers on my route/i) as HTMLInputElement;
    await fireEvent.click(toggle);
    expect(store.isEnabled()).toBe(true);
    expect(localStorage.getItem(PRESENCE_OPT_IN_KEY)).toBe('true');
    await fireEvent.click(toggle);
    expect(store.isEnabled()).toBe(false);
  });

  it('is disabled for a guest, with "Sign in to row with others"', () => {
    const store = new PresenceOptInStore();
    store.setEnabled(true);
    render(SettingsPanel, { isOpen: true, onClose: () => {}, intervalsIcuAthleteId: null, presenceOptInStore: store });
    const toggle = screen.getByLabelText(/show me to other rowers on my route/i) as HTMLInputElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.checked).toBe(false);
    expect(screen.getByTestId('settings-presence-signed-out').textContent).toMatch(/Sign in to row with others/);
  });

  it('follows a flip made elsewhere (a profile sync)', () => {
    const store = new PresenceOptInStore();
    render(SettingsPanel, { isOpen: true, onClose: () => {}, intervalsIcuAthleteId: 'i123', presenceOptInStore: store });
    store.setEnabled(true);
    flushSync();
    expect((screen.getByLabelText(/show me to other rowers on my route/i) as HTMLInputElement).checked).toBe(true);
  });
});

describe('SettingsPanel name others see (#1419 RR-21 FR1)', () => {
  beforeEach(() => localStorage.clear());
  const open = (profileName: string | null = 'Daniel Wood') => {
    const store = new PresenceNameStore(localStorage);
    render(SettingsPanel, { isOpen: true, onClose: () => {}, intervalsIcuAthleteId: 'i123', presenceNameStore: store, profileName });
    return store;
  };

  it('defaults to a typed name, showing as Guest until one is typed', async () => {
    const store = open();
    expect((screen.getByTestId('settings-presence-name-handle') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId('settings-presence-shown-as').textContent).toMatch(/Others see you as Guest/);
    await fireEvent.input(screen.getByTestId('settings-presence-handle'), { target: { value: 'Sam W' } });
    expect(store.get()).toEqual({ mode: 'handle', handle: 'Sam W' });
    expect(screen.getByTestId('settings-presence-shown-as').textContent).toMatch(/Others see you as Sam W/);
  });

  it('says why a bad handle shows as Guest', async () => {
    open();
    await fireEvent.input(screen.getByTestId('settings-presence-handle'), { target: { value: 'S!' } });
    expect(screen.getByTestId('settings-presence-handle-invalid')).toBeTruthy();
    expect(screen.getByTestId('settings-presence-shown-as').textContent).toMatch(/Guest/);
  });

  it('offers the profile\'s first name and initial, and Anonymous', async () => {
    const store = open();
    await fireEvent.click(screen.getByTestId('settings-presence-name-profile'));
    expect(store.get().mode).toBe('profile');
    expect(screen.getByTestId('settings-presence-shown-as').textContent).toMatch(/Daniel W/);
    await fireEvent.click(screen.getByTestId('settings-presence-name-anonymous'));
    expect(store.get().mode).toBe('anonymous');
    expect(screen.getByTestId('settings-presence-shown-as').textContent).toMatch(/Guest/);
  });

  it('hides the profile choice with no profile name', () => {
    open(null);
    expect(screen.queryByTestId('settings-presence-name-profile')).toBeNull();
  });
});


describe('SettingsPanel layout (#1523 UX-15)', () => {
  beforeEach(() => localStorage.clear());

  const base = () => ({
    isOpen: true,
    onClose: vi.fn(),
    crashReportsPreferenceStore: new CrashReportsPreferenceStore(),
    intervalsIcuAthleteId: 'i1',
  });

  it('FR1: a Graphics section with the quality picker sets the quality', async () => {
    const graphics = { quality: 'auto' as const, setQuality: vi.fn() };
    render(SettingsPanel, { ...base(), graphics });
    expect(screen.getByRole('heading', { name: 'Graphics' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('radio', { name: 'Low' }));
    expect(graphics.setQuality).toHaveBeenCalledWith('low');
  });

  it('#1603 FR1/FR2: shows the tier Auto picked and re-checks the device', async () => {
    localStorage.setItem('virtualrow:auto-tier:v1', JSON.stringify({ tier: 'low', source: 'governor', storedAt: Date.now() }));
    render(SettingsPanel, { ...base(), graphics: { quality: 'auto' as const, setQuality: vi.fn() } });
    const status = screen.getByTestId('graphics-auto-status');
    expect(status.textContent).toBe('Auto (now: Low, lowered to keep rows smooth)');
    await fireEvent.click(screen.getByRole('button', { name: 'Check this device again' }));
    expect(localStorage.getItem('virtualrow:auto-tier:v1')).toBeNull();
    expect(screen.getByTestId('graphics-auto-status').textContent).toBe('Auto (checks this device on your next row)');
  });

  it('FR2: sections in order of use: Row with others, Row screen, Graphics, Diagnostics', () => {
    render(SettingsPanel, { ...base(), graphics: { quality: 'auto' as const, setQuality: vi.fn() } });
    const titles = Array.from(document.querySelectorAll('.settings-panel h3')).map((h) => h.textContent?.trim());
    expect(titles).toEqual(['Row with others', 'Row screen', 'Graphics', 'Diagnostics']);
    // The row-screen settings sit under "Row screen".
    expect(screen.getByRole('heading', { name: 'Laptop tiles' }).tagName).toBe('H4');
  });

  it('FR7: links to Preferences for rower, boat and accounts', async () => {
    const onClose = vi.fn();
    render(SettingsPanel, { ...base(), onClose, preferencesHref: '/virtualrow/app/profile' });
    const link = screen.getByRole('link', { name: 'Rower, boat and accounts' });
    expect(link.getAttribute('href')).toBe('/virtualrow/app/profile');
    await fireEvent.click(link);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('SettingsPanel map credits (#1524 UX-16 FR4)', () => {
  it('lists the full credits the minimap shortens', () => {
    render(SettingsPanel, { isOpen: true, onClose: vi.fn(), crashReportsPreferenceStore: new CrashReportsPreferenceStore(), intervalsIcuAthleteId: null });
    const credits = screen.getByTestId('settings-map-credits').textContent ?? '';
    expect(credits).toContain('© OpenStreetMap contributors');
    expect(credits).toContain('Copernicus DEM GLO-90');
  });
});

describe('SettingsPanel row view (#1605 FR1)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('offers Immersive (picked for a new rower) and Classic, and keeps the choice', async () => {
    const { HudLayoutPreferenceStore } = await import('../lib/adapters/hudLayoutPreferenceStore');
    const { rowViewOf } = await import('../lib/ui/rowHudPlan');
    const store = new HudLayoutPreferenceStore();
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: new CrashReportsPreferenceStore(),
      intervalsIcuAthleteId: null,
      hudLayoutStore: store,
    });
    const immersive = screen.getByTestId<HTMLInputElement>('settings-row-view-immersive');
    const classic = screen.getByTestId<HTMLInputElement>('settings-row-view-classic');
    expect(immersive.checked).toBe(true);
    expect(classic.checked).toBe(false);
    await fireEvent.click(classic);
    flushSync();
    expect(rowViewOf(store.get())).toBe('classic');
    expect(classic.checked).toBe(true);
  });
});

describe('SettingsPanel heart-rate zones (#1610 D1)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const renderWith = async (seed?: Record<string, unknown>) => {
    const { HeartRateProfileStore } = await import('../lib/adapters/heartRateProfileStore');
    const store = new HeartRateProfileStore();
    if (seed) store.set(seed);
    render(SettingsPanel, {
      isOpen: true,
      onClose: () => {},
      crashReportsPreferenceStore: new CrashReportsPreferenceStore(),
      intervalsIcuAthleteId: null,
      heartRateStore: store,
    });
    return store;
  };

  it('hints where zones come from when there are none', async () => {
    await renderWith();
    expect(screen.getByTestId('settings-hr-zones-hint').textContent).toContain('max heart rate');
    expect(screen.queryByTestId('settings-hr-zones-source')).toBeNull();
  });

  it('keeps the max heart rate typed in and says the zones come from it', async () => {
    const store = await renderWith();
    const input = screen.getByTestId<HTMLInputElement>('settings-max-hr');
    await fireEvent.change(input, { target: { value: '188' } });
    flushSync();
    expect(store.get().maxHr).toBe(188);
    expect(screen.getByTestId('settings-hr-zones-source').textContent).toContain('max heart rate');
  });

  it('clears the max heart rate when the field is emptied', async () => {
    const store = await renderWith({ maxHr: 190 });
    await fireEvent.change(screen.getByTestId<HTMLInputElement>('settings-max-hr'), { target: { value: '' } });
    flushSync();
    expect(store.get().maxHr).toBeNull();
  });

  it('keeps weight, sex and training level for the VO2max estimate (#1761 D3)', async () => {
    const store = await renderWith();
    await fireEvent.change(screen.getByTestId<HTMLInputElement>('settings-weight'), { target: { value: '72.5' } });
    await fireEvent.change(screen.getByTestId<HTMLSelectElement>('settings-sex'), { target: { value: 'F' } });
    await fireEvent.change(screen.getByTestId<HTMLSelectElement>('settings-training-level'), { target: { value: 'high' } });
    flushSync();
    expect(store.get()).toMatchObject({ weightKg: 72.5, sex: 'F', trainingLevel: 'high' });
    await fireEvent.change(screen.getByTestId<HTMLInputElement>('settings-weight'), { target: { value: '' } });
    flushSync();
    expect(store.get().weightKg).toBeNull();
  });

  it('names intervals.icu when its rowing zones are kept', async () => {
    await renderWith({ maxHr: 190, zones: [120, 140, 155, 170, 200] });
    expect(screen.getByTestId('settings-hr-zones-source').textContent).toContain('intervals.icu');
  });
});
