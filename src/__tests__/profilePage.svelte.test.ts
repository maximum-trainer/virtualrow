import { render, fireEvent, screen } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import ProfilePageHarness from './fixtures/ProfilePageHarness.svelte';
import AuthButtonProfileHarness from './fixtures/AuthButtonProfileHarness.svelte';
import { AuthStore } from '../lib/ui/auth.svelte';
import { CrewPreferenceStore, CREW_PREFERENCE_STORAGE_KEY } from '../lib/ui/useCrewPreference.svelte';
import { RowerAppearanceStore } from '../lib/ui/useRowerAppearance.svelte';
import { ROWER_APPEARANCE_STORAGE_KEY } from '../lib/adapters/rowerAppearanceService';
import { ALL_PERFORMANCE_MODES } from '../lib/domain/performanceTier';
import { GRAPHICS_FEATURES_STORAGE_KEY } from '../lib/scene/graphicsFeatures';
import type { AuthPort } from '../lib/ports';
import type { AuthUser } from '../lib/types/index';
import type { C2AuthService, C2User } from '../lib/adapters/c2AuthService';
import { Effect } from 'effect';
import type { StravaAuthService, StravaUser } from '../lib/adapters/stravaAuthService';
import type { PartnerPushPreference } from '../lib/adapters/partnerLinkStore';

/** A push setting held in memory, as the partner store's facade presents it. */
function memoryPref(initial = false): PartnerPushPreference & { listeners: Set<(v: boolean) => void> } {
  let value = initial;
  const listeners = new Set<(v: boolean) => void>();
  return {
    listeners,
    isEnabled: () => value,
    setEnabled: (next) => {
      value = next;
      for (const l of listeners) l(next);
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

/** The partner store's change feed, driven by the test. */
function linksFeed() {
  const listeners = new Set<() => void>();
  return {
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    changed: () => {
      for (const l of listeners) l();
    },
  };
}

function stubStrava(user: StravaUser | null = null, overrides: Partial<StravaAuthService> = {}): StravaAuthService {
  return {
    isEnabled: true,
    isLinked: user !== null,
    getUser: vi.fn(() => user),
    startLogin: vi.fn(),
    disconnect: vi.fn(() => Effect.void),
    hydrateFromStore: vi.fn(() => Effect.succeed(null)),
    ...overrides,
  } as unknown as StravaAuthService;
}

function stubC2(user: C2User | null = null, overrides: Partial<C2AuthService> = {}): C2AuthService {
  return {
    isEnabled: true,
    isLinked: user !== null,
    getUser: vi.fn(() => user),
    startLogin: vi.fn(),
    handleCallback: vi.fn(async () => null),
    disconnect: vi.fn(async () => {}),
    hydrateFromStore: vi.fn(async () => null),
    ...overrides,
  } as unknown as C2AuthService;
}

const USER: AuthUser = { id: 'i1', name: 'Dana Rower', email: 'dana@example.com' };

function stubAuth(user: AuthUser | null = null, startLogin = vi.fn(async () => {})): AuthPort {
  return {
    getUser: () => user,
    startLogin,
    handleCallback: vi.fn(async () => null),
    logout: vi.fn(),
    getAccessToken: vi.fn(() => null),
    getLastError: vi.fn(() => null),
    getLastErrorClass: vi.fn(() => null),
    refreshAccessToken: vi.fn(async () => false),
    scheduleRefresh: vi.fn(),
    isAuthenticated: vi.fn(() => user !== null),
  } as unknown as AuthPort;
}

beforeEach(() => {
  localStorage.removeItem(GRAPHICS_FEATURES_STORAGE_KEY);
  localStorage.removeItem(CREW_PREFERENCE_STORAGE_KEY);
  localStorage.removeItem(ROWER_APPEARANCE_STORAGE_KEY);
});

// #777: the profile page hosts linked accounts, the moved appearance picker and
// a reserved Preferences stub.
describe('ProfilePage.svelte', () => {
  it('renders the three sections and a link back to the Row screen', () => {
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(null)),
      backHref: '/virtualrow/app/',
    });

    expect(container.querySelector('[data-testid="profile-page"]')).not.toBeNull();
    for (const id of ['linked-accounts', 'rower-appearance', 'preferences']) {
      expect(container.querySelector(`[data-testid="profile-section-${id}"] h2`)).not.toBeNull();
    }
    expect(container.querySelector('.profile-page__back')?.getAttribute('href')).toBe(
      '/virtualrow/app/',
    );
  });

  it('#1144 links to the Progress page beside the back link', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), backHref: '/virtualrow/app/' });
    expect(container.querySelector('[data-testid="profile-progress-link"]')?.getAttribute('href')).toBe('/virtualrow/app/progress');
    // The profile-page spec clicks the one back link; the progress link is not one.
    expect(container.querySelectorAll('.profile-page__back')).toHaveLength(1);
  });

  it('#1520 (UX-12) FR4/FR5 is headed "Preferences", like the header button, in one main', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), backHref: '/virtualrow/app/' });
    expect(container.querySelector('h1')?.textContent).toBe('Preferences');
    expect(container.querySelectorAll('main')).toHaveLength(1);
  });

  it('defaults the back link to the site root', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)) });
    expect(container.querySelector('.profile-page__back')?.getAttribute('href')).toBe('/');
  });

  it('hosts the rower appearance picker, Neutral / Female / Male included', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)) });
    const section = container.querySelector('[data-testid="profile-section-rower-appearance"]');
    expect(section?.querySelector('[data-testid="rower-appearance"]')).not.toBeNull();
    const builds = section?.querySelectorAll('[aria-label="Build"][role="radiogroup"] [role="radio"]');
    expect(Array.from(builds ?? []).map((el) => el.textContent?.trim())).toEqual(['Neutral', 'Female', 'Male']);
  });

  it('offers the crew the next row draws: the puppets at every quality, the first crews with them switched off', () => {
    const labels = (mode: string): (string | undefined)[] => {
      vi.stubGlobal('__VIRTUALROW_PERFORMANCE_MODE', mode);
      const { container, unmount } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)) });
      const radios = Array.from(container.querySelectorAll('[role="radio"]')).map((el) => el.textContent?.trim());
      unmount();
      return radios;
    };
    for (const mode of ALL_PERFORMANCE_MODES) {
      expect(labels(mode), mode).toEqual(expect.arrayContaining(['Puppet', 'Human', 'Neutral', 'Female', 'Male']));
    }
    localStorage.setItem(GRAPHICS_FEATURES_STORAGE_KEY, '-puppet-rower');
    expect(labels('medium')).toEqual(expect.arrayContaining(['Auto', 'Female', 'Male']));
    expect(labels('medium')).not.toContain('Neutral');
    vi.unstubAllGlobals();
  });

  it('persists a build and a colour through the shared store', async () => {
    const rowerAppearance = new RowerAppearanceStore();
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), rowerAppearance });
    const stored = (): unknown => JSON.parse(localStorage.getItem(ROWER_APPEARANCE_STORAGE_KEY) ?? 'null');

    const female = Array.from(container.querySelectorAll<HTMLElement>('[role="radio"]')).find(
      (el) => el.textContent?.trim() === 'Female',
    );
    await fireEvent.click(female!);
    expect(rowerAppearance.appearance.figure).toBe('female');

    const swatch = container.querySelector<HTMLElement>(
      '.rower-appearance-swatches[aria-label="Top colour"] [role="radio"]:not(.is-selected)',
    );
    await fireEvent.click(swatch!);
    expect(rowerAppearance.appearance.top).not.toBe('navy');
    expect(stored()).toMatchObject({ figure: 'female', top: rowerAppearance.appearance.top });
  });

  it('persists a first crew, where those row', async () => {
    localStorage.setItem(GRAPHICS_FEATURES_STORAGE_KEY, '-puppet-rower');
    const crew = new CrewPreferenceStore();
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), crew });
    const female = Array.from(container.querySelectorAll<HTMLElement>('[role="radio"]')).find(
      (el) => el.textContent?.includes('Female'),
    );
    await fireEvent.click(female!);
    expect(crew.preference).toBe('female');
    expect(localStorage.getItem(CREW_PREFERENCE_STORAGE_KEY)).toBe('female');
  });

  // #1707 AC8 — intervals.icu is the sign-in itself (the header), not a linked account.
  it('lists only Strava and Concept2 under Linked accounts', () => {
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: stubC2(),
      stravaService: stubStrava(),
    });
    const rows = [...container.querySelectorAll('[data-testid="profile-section-linked-accounts"] [data-testid^="linked-account-"]')];
    expect(rows.map((r) => r.getAttribute('data-testid')).sort()).toEqual(['linked-account-concept2', 'linked-account-strava']);
    expect(container.querySelector('[data-testid="linked-account-intervals-icu"]')).toBeNull();
    expect(container.querySelector('[data-testid="profile-section-linked-accounts"]')!.textContent).not.toContain('intervals.icu');
  });

  // #1707 AC1 — signed out, neither partner can be linked, and none shows as linked.
  it('signed out, both rows are not connected, with a disabled Connect and a sign-in hint', () => {
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(null)),
      // Even a service that still reports a user is not shown signed out.
      c2Service: stubC2({ id: '42', username: 'rower1' }),
      stravaService: stubStrava({ id: '9', name: 'Ada Row' }),
    });
    const c2 = container.querySelector('[data-testid="linked-account-concept2"]')!;
    const strava = container.querySelector('[data-testid="linked-account-strava"]')!;
    expect(c2.textContent).toContain('Sign in first, then link Concept2.');
    expect(strava.textContent).toContain('Sign in first, then link Strava.');
    for (const row of [c2, strava]) {
      expect(row.textContent).not.toContain('Connected as');
      const button = row.querySelector<HTMLButtonElement>('button')!;
      expect(button.textContent).toMatch(/Connect/);
      expect(button.disabled).toBe(true);
    }
    expect(container.textContent).not.toContain('rower1');
    expect(container.textContent).not.toContain('Ada Row');
  });

  it('follows the partner store: a sign-out reset clears the rows, a restore fills them (AC2, AC3)', async () => {
    let c2User: C2User | null = { id: '42', username: 'rower1' };
    let stravaUser: StravaUser | null = { id: '9', name: 'Ada Row' };
    const links = linksFeed();
    const { container, findByText } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: stubC2(null, { getUser: vi.fn(() => c2User) }),
      stravaService: stubStrava(null, { getUser: vi.fn(() => stravaUser) }),
      links,
    });
    await findByText('Connected as rower1');
    c2User = null;
    stravaUser = null;
    links.changed();
    await vi.waitFor(() => expect(container.textContent).not.toContain('Connected as'));
    stravaUser = { id: '9', name: 'Ada Row' };
    links.changed();
    await findByText('Connected as Ada Row');
  });

  it('does not itself restore links from D1: the session does (AC3)', () => {
    const c2 = stubC2();
    const strava = stubStrava();
    render(ProfilePageHarness, { store: new AuthStore(stubAuth(USER)), c2Service: c2, stravaService: strava });
    expect(c2.hydrateFromStore).not.toHaveBeenCalled();
    expect(strava.hydrateFromStore).not.toHaveBeenCalled();
  });

  it('offers an unlinked Concept2 row that starts the OAuth flow', async () => {
    const service = stubC2(null);
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: service,
    });
    const row = container.querySelector('[data-testid="linked-account-concept2"]')!;
    expect(row.textContent).toContain('Link your Concept2');
    const connect = row.querySelector<HTMLButtonElement>('.linked-account__action--primary')!;
    expect(connect.textContent).toContain('Connect Concept2');
    await fireEvent.click(connect);
    expect(service.startLogin).toHaveBeenCalledTimes(1);
  });

  it('shows a linked Concept2 account with a Disconnect that clears it', async () => {
    const service = stubC2({ id: '42', username: 'rower1' });
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: service,
    });
    const row = container.querySelector('[data-testid="linked-account-concept2"]')!;
    expect(row.textContent).toContain('Connected as rower1');
    const disconnect = row.querySelector<HTMLButtonElement>('.linked-account__action')!;
    expect(disconnect.textContent).toContain('Disconnect');
    await fireEvent.click(disconnect);
    expect(service.disconnect).toHaveBeenCalledTimes(1);
  });

  it('keeps the Concept2-push toggle disabled while no account is linked', () => {
    const pref = memoryPref();
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: stubC2(null),
      c2Pref: pref,
    });
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="profile-preference-c2-push"] input[type="checkbox"]',
    )!;
    expect(toggle.disabled).toBe(true);
    expect(toggle.checked).toBe(false);
  });

  it('enables the Concept2-push toggle for a linked account and flips the preference on tick (D5(a))', async () => {
    const pref = memoryPref();
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: stubC2({ id: '1', username: 'u' }),
      c2Pref: pref,
    });
    const toggle = container.querySelector<HTMLInputElement>(
      '[data-testid="profile-preference-c2-push"] input[type="checkbox"]',
    )!;
    expect(toggle.disabled).toBe(false);
    expect(toggle.checked).toBe(false);
    await fireEvent.click(toggle);
    expect(pref.isEnabled()).toBe(true);
  });

  it('describes the Concept2 push as automatic, not tied to a Save button (2026-12-30)', () => {
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: stubC2({ id: '1', username: 'u' }),
      c2Pref: memoryPref(),
    });
    const label = container.querySelector('[data-testid="profile-preference-c2-push"]')!.textContent ?? '';
    expect(label).toContain('Post every finished row to Concept2 Logbook automatically.');
    expect(label).not.toMatch(/when I save/i);
  });

  it('disables the Concept2 button when the Worker feature is not available', () => {
    const service = stubC2(null, { isEnabled: false });
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      c2Service: service,
    });
    const row = container.querySelector('[data-testid="linked-account-concept2"]')!;
    expect(row.textContent).toContain('unavailable in this build');
    expect(row.querySelector<HTMLButtonElement>('button')?.disabled).toBe(true);
  });

  it('#1523 FR6: no "will land here" placeholder line', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), stravaService: stubStrava() });
    expect(container.textContent).not.toContain('will land here');
  });

  // #417 — link Strava on the profile, and one yes/no setting.
  it('asks a guest to sign in before linking Strava', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), stravaService: stubStrava() });
    const row = container.querySelector('[data-testid="linked-account-strava"]')!;
    expect(row.textContent).toContain('Sign in first, then link Strava.');
    expect(row.querySelector<HTMLButtonElement>('button')?.disabled).toBe(true);
  });

  it('starts the Strava link for a signed-in athlete', async () => {
    const strava = stubStrava();
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(USER)), stravaService: strava });
    const row = container.querySelector('[data-testid="linked-account-strava"]')!;
    const connect = row.querySelector<HTMLButtonElement>('.linked-account__action--primary')!;
    expect(connect.textContent).toContain('Connect Strava');
    await fireEvent.click(connect);
    expect(strava.startLogin).toHaveBeenCalledTimes(1);
  });

  it('a setting changed on another device shows as soon as the store has it (AC4)', async () => {
    const pref = memoryPref();
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      stravaService: stubStrava({ id: '9', name: 'Ada Row' }),
      stravaPref: pref,
    });
    const toggle = container.querySelector<HTMLInputElement>('[data-testid="profile-preference-strava-push"] input')!;
    expect(toggle.checked).toBe(false);
    pref.setEnabled(true);
    await vi.waitFor(() => expect(toggle.checked).toBe(true));
  });

  it('turns the Strava push on for a linked account, and disconnects', async () => {
    const pref = memoryPref();
    const strava = stubStrava({ id: '9', name: 'Ada Row' });
    const { container } = render(ProfilePageHarness, {
      store: new AuthStore(stubAuth(USER)),
      stravaService: strava,
      stravaPref: pref,
    });
    const toggle = container.querySelector<HTMLInputElement>('[data-testid="profile-preference-strava-push"] input')!;
    expect(toggle.disabled).toBe(false);
    expect(toggle.checked).toBe(false);
    await fireEvent.click(toggle);
    expect(pref.isEnabled()).toBe(true);

    const row = container.querySelector('[data-testid="linked-account-strava"]')!;
    await fireEvent.click(row.querySelector<HTMLButtonElement>('.linked-account__action')!);
    expect(strava.disconnect).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(row.textContent).toContain('Link your Strava account'));
  });

  it('keeps the Strava push setting disabled while nothing is linked', () => {
    const { container } = render(ProfilePageHarness, { store: new AuthStore(stubAuth(USER)), stravaService: stubStrava() });
    expect(container.querySelector<HTMLInputElement>('[data-testid="profile-preference-strava-push"] input')!.disabled).toBe(true);
  });

  it('#1523 FR7: "Row screen settings" opens the gear panel', async () => {
    const onOpenSettings = vi.fn();
    render(ProfilePageHarness, { store: new AuthStore(stubAuth(null)), onOpenSettings });
    await fireEvent.click(screen.getByRole('button', { name: 'Row screen settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});

// #777 D2 / D8: AuthButton's ways into the profile page.
describe('AuthButton profile entry points', () => {
  it('gives a guest a Preferences link to the profile page', () => {
    const { container } = render(AuthButtonProfileHarness, {
      store: new AuthStore(stubAuth(null)),
      profileHref: '/virtualrow/app/profile',
    });
    const link = container.querySelector('.auth-profile-link');
    expect(link?.getAttribute('href')).toBe('/virtualrow/app/profile');
    expect(link?.getAttribute('aria-label')).toBe('Preferences');
    expect(container.querySelector('.auth-button--signin')).not.toBeNull();
  });

  it('defaults the profile link to /profile', () => {
    const { container } = render(AuthButtonProfileHarness, { store: new AuthStore(stubAuth(null)) });
    expect(container.querySelector('.auth-profile-link')?.getAttribute('href')).toBe('/profile');
  });

  it('adds Profile to a signed-in athlete’s menu, which closes on click', async () => {
    const { container } = render(AuthButtonProfileHarness, {
      store: new AuthStore(stubAuth(USER)),
      profileHref: '/profile',
    });
    await fireEvent.click(container.querySelector('.auth-user-trigger')!);
    const item = container.querySelector('.auth-dropdown-item--profile');
    expect(item?.getAttribute('role')).toBe('menuitem');
    expect(item?.getAttribute('href')).toBe('/profile');
    item!.addEventListener('click', (e) => e.preventDefault());
    await fireEvent.click(item!);
    expect(container.querySelector('.auth-dropdown')).toBeNull();
  });

  it('hides both entry points during a row', async () => {
    const guest = render(AuthButtonProfileHarness, {
      store: new AuthStore(stubAuth(null)),
      showProfile: false,
    });
    expect(guest.container.querySelector('.auth-profile-link')).toBeNull();

    const signedIn = render(AuthButtonProfileHarness, {
      store: new AuthStore(stubAuth(USER)),
      showProfile: false,
    });
    await fireEvent.click(signedIn.container.querySelector('.auth-user-trigger')!);
    expect(signedIn.container.querySelector('.auth-dropdown-item--profile')).toBeNull();
    expect(signedIn.container.querySelector('.auth-dropdown-item--signout')).not.toBeNull();
  });
});
