<!--
  Profile page (#777). The home for settings that belong to the athlete rather
  than to one row: linked accounts, their devices (#1627, moved off the Row
  screen), the rower's appearance (moved off the Row screen) and Preferences. Everything
  here reads and writes the same stores the Row screen used, so nothing new is
  persisted (FR9) and the engine is untouched (FR10).
-->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { getAuth } from './authContext';
  import { CrewPreferenceStore } from './useCrewPreference.svelte';
  import { RowerAppearanceStore } from './useRowerAppearance.svelte';
  import RowerAppearancePicker from './RowerAppearancePicker.svelte';
  import { readGraphicsFeatures } from '../adapters/graphicsFeatureSource';
  import { puppetFigureFor } from '../scene/graphicsFeatures';
  import { resolvePerformanceMode } from '../scene/constants';
  import { getGraphicsStore } from './graphicsContext';
  import type { C2AuthService, C2User } from '../adapters/c2AuthService';
  import { sharedC2Auth } from './sharedC2';
  import { c2PushPreferenceStore, type C2PushPreferenceStore } from '../adapters/c2PushPreferenceStore';
  import {
    gameTelemetryPreferenceStore,
    type GameTelemetryPreferenceStore,
  } from '../adapters/gameSessionTelemetryPreferenceStore';
  import { Either } from 'effect';
  import { runEither } from '../entry/runEffect';
  import type { StravaAuthService, StravaUser } from '../adapters/stravaAuthService';
  import {
    stravaPushPreferenceStore,
    type StravaPushPreferenceStore,
  } from '../adapters/stravaPushPreferenceStore';
  import { sharedStravaAuth, sharedStravaPushSync } from './sharedStrava';
  import './ProfilePage.css';

  interface Props {
    /** Path back to the Row screen; the route passes `base + '/'`. */
    backHref?: string;
    crew?: CrewPreferenceStore;
    rowerAppearance?: RowerAppearanceStore;
    /** Test seam — tests pass a stub so no network or redirect happens. */
    c2Service?: C2AuthService;
    /** Test seam — tests pass a fresh store so localStorage doesn't bleed. */
    c2Pref?: C2PushPreferenceStore;
    /** Test seam — tests pass a fresh store so localStorage doesn't bleed. */
    gameTelemetryPref?: GameTelemetryPreferenceStore;
    /** #417 test seams — a stub link and a fresh setting store. */
    stravaService?: StravaAuthService;
    stravaPref?: StravaPushPreferenceStore;
    /** #417 — pull the setting from the athlete's other devices. Tests pass a no-op. */
    syncStravaPref?: () => Promise<void>;
    /** #1523 (UX-15) FR7 — opens the gear panel's row-screen settings. */
    onOpenSettings?: (() => void) | undefined;
    /**
     * #1627 FR1 — the Devices section's body: machine type, heart-rate strap,
     * pair and test. The route supplies it, as it needs the app's session.
     */
    devices?: Snippet | undefined;
  }

  let {
    backHref = '/',
    crew = new CrewPreferenceStore(),
    rowerAppearance = new RowerAppearanceStore(),
    c2Service = sharedC2Auth(),
    c2Pref = c2PushPreferenceStore,
    gameTelemetryPref = gameTelemetryPreferenceStore,
    stravaService = sharedStravaAuth(),
    stravaPref = stravaPushPreferenceStore,
    syncStravaPref = () => sharedStravaPushSync()?.sync() ?? Promise.resolve(),
    onOpenSettings = undefined,
    devices = undefined,
  }: Props = $props();

  // `puppet-rower` — the picker offers the crew the next row will draw, which
  // the quality decides: the one chosen, or what Auto comes to on this device.
  const graphics = getGraphicsStore();
  const puppetRows = $derived(
    typeof window !== 'undefined' &&
      puppetFigureFor(readGraphicsFeatures(window, graphics?.performanceMode ?? resolvePerformanceMode()).flags) !== null,
  );

  const auth = getAuth();
  let loginError = $state<string | null>(null);
  // svelte-ignore state_referenced_locally
  let c2User = $state<C2User | null>(c2Service.getUser());
  let c2Error = $state<string | null>(null);
  let c2Busy = $state(false);
  // svelte-ignore state_referenced_locally
  let c2PushEnabled = $state(c2Pref.isEnabled());

  // svelte-ignore state_referenced_locally
  let stravaUser = $state<StravaUser | null>(stravaService.getUser());
  let stravaError = $state<string | null>(null);
  let stravaBusy = $state(false);
  // svelte-ignore state_referenced_locally
  let stravaPushEnabled = $state(stravaPref.isEnabled());

  onMount(() => {
    // #417 — a Strava link made on another device comes back from D1, and
    // so does the yes/no push setting.
    if (!stravaUser && stravaService.isEnabled) {
      void runEither(stravaService.hydrateFromStore()).then((outcome) => {
        if (Either.isRight(outcome) && outcome.right) stravaUser = outcome.right;
      });
    }
    const unsubscribe = stravaPref.subscribe((next) => {
      stravaPushEnabled = next;
    });
    syncStravaPref().catch(() => { /* soft-fail: the local copy stands */ });
    return unsubscribe;
  });

  onMount(() => {
    // #999 FR5 / AC4 — recover a Logbook link from D1 so a fresh browser
    // sees the same linked account. Guest or offline → no-op.
    if (!c2User && c2Service.isEnabled) {
      c2Service
        .hydrateFromStore()
        .then((user) => {
          if (user) c2User = user;
        })
        .catch(() => { /* soft-fail */ });
    }
  });

  function connect() {
    loginError = null;
    auth.login().catch((err: unknown) => {
      loginError = err instanceof Error ? err.message : 'Login failed';
    });
  }

  function connectC2() {
    c2Error = null;
    try {
      c2Service.startLogin();
    } catch (err) {
      c2Error = err instanceof Error ? err.message : 'Could not start Concept2 sign-in';
    }
  }

  async function disconnectC2() {
    c2Busy = true;
    try {
      await c2Service.disconnect();
      c2User = null;
    } finally {
      c2Busy = false;
    }
  }

  function toggleC2Push(event: Event) {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    c2Pref.setEnabled(checked);
    c2PushEnabled = checked;
  }

  function connectStrava() {
    stravaError = null;
    try {
      stravaService.startLogin();
    } catch (err) {
      stravaError = err instanceof Error ? err.message : 'Could not start the Strava link';
    }
  }

  async function disconnectStrava() {
    stravaBusy = true;
    try {
      await runEither(stravaService.disconnect());
      stravaUser = null;
    } finally {
      stravaBusy = false;
    }
  }

  function toggleStravaPush(event: Event) {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    stravaPref.setEnabled(checked);
    stravaPushEnabled = checked;
  }

  // svelte-ignore state_referenced_locally
  let gameTelemetryEnabled = $state(gameTelemetryPref.isEnabled());

  function toggleGameTelemetry(event: Event) {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    gameTelemetryPref.setEnabled(checked);
    gameTelemetryEnabled = checked;
  }
</script>

<main class="profile-page" data-testid="profile-page" aria-labelledby="profile-heading">
  <header class="profile-page__header">
    <a class="profile-page__back" href={backHref}>← Back to Row</a>
    <h1 id="profile-heading" class="profile-page__title">Preferences</h1>
    <!-- #1144: PBs, calendar and the Thames journey live on their own page. -->
    <a class="profile-page__progress" data-testid="profile-progress-link" href={`${backHref.replace(/\/$/, '')}/progress`}>Your progress →</a>
  </header>

  <section
    class="profile-section"
    data-testid="profile-section-linked-accounts"
    aria-labelledby="profile-linked-accounts"
  >
    <h2 id="profile-linked-accounts" class="profile-section__title">Linked accounts</h2>
    <ul class="linked-accounts">
      <li class="linked-account" data-testid="linked-account-intervals-icu">
        <div class="linked-account__info">
          <span class="linked-account__name">intervals.icu</span>
          {#if auth.isLoading}
            <span class="linked-account__status">Signing in…</span>
          {:else if auth.isAuthenticated && auth.user}
            <span class="linked-account__status linked-account__status--connected">
              Connected as {auth.user.name}
            </span>
          {:else}
            <span class="linked-account__status">
              Sign in to save your rows and load today's workout.
            </span>
          {/if}
        </div>
        {#if !auth.isLoading}
          {#if auth.isAuthenticated && auth.user}
            <button type="button" class="linked-account__action" onclick={() => auth.logout()}>
              Disconnect
            </button>
          {:else}
            <button
              type="button"
              class="linked-account__action linked-account__action--primary"
              onclick={connect}
            >
              Connect intervals.icu
            </button>
          {/if}
        {/if}
        {#if loginError}
          <p class="linked-account__error" role="alert">{loginError}</p>
        {/if}
      </li>
      <li class="linked-account" data-testid="linked-account-concept2">
        <div class="linked-account__info">
          <span class="linked-account__name">Concept2 Logbook</span>
          {#if c2User}
            <span class="linked-account__status linked-account__status--connected">
              Connected as {c2User.username}
            </span>
          {:else if !c2Service.isEnabled}
            <span class="linked-account__status">
              Concept2 linking is unavailable in this build.
            </span>
          {:else}
            <span class="linked-account__status">
              Link your Concept2 account to push rows to your online logbook.
            </span>
          {/if}
        </div>
        {#if c2User}
          <button
            type="button"
            class="linked-account__action"
            disabled={c2Busy}
            onclick={disconnectC2}
          >
            Disconnect
          </button>
        {:else if c2Service.isEnabled}
          <button
            type="button"
            class="linked-account__action linked-account__action--primary"
            onclick={connectC2}
          >
            Connect Concept2
          </button>
        {:else}
          <button type="button" class="linked-account__action" disabled>Connect Concept2</button>
        {/if}
        {#if c2Error}
          <p class="linked-account__error" role="alert">{c2Error}</p>
        {/if}
      </li>
      <li class="linked-account" data-testid="linked-account-strava">
        <div class="linked-account__info">
          <span class="linked-account__name">Strava</span>
          {#if stravaUser}
            <span class="linked-account__status linked-account__status--connected">
              Connected as {stravaUser.name}
            </span>
          {:else if !stravaService.isEnabled}
            <span class="linked-account__status">Strava linking is unavailable in this build.</span>
          {:else if !auth.isAuthenticated}
            <span class="linked-account__status">Sign in with intervals.icu first, then link Strava.</span>
          {:else}
            <span class="linked-account__status">
              Link your Strava account to post your rows there automatically.
            </span>
          {/if}
        </div>
        {#if stravaUser}
          <button type="button" class="linked-account__action" disabled={stravaBusy} onclick={disconnectStrava}>
            Disconnect
          </button>
        {:else}
          <button
            type="button"
            class="linked-account__action linked-account__action--primary"
            disabled={!stravaService.isEnabled || !auth.isAuthenticated}
            onclick={connectStrava}
          >
            Connect Strava
          </button>
        {/if}
        {#if stravaError}
          <p class="linked-account__error" role="alert">{stravaError}</p>
        {/if}
      </li>
    </ul>
  </section>

  {#if devices}
    <section class="profile-section" data-testid="profile-section-devices" aria-labelledby="profile-devices">
      <h2 id="profile-devices" class="profile-section__title">Devices</h2>
      <p class="profile-section__hint">
        Set up your rowing machine and heart-rate monitor once. Before each row a short check connects them.
      </p>
      {@render devices()}
    </section>
  {/if}

  <section
    class="profile-section"
    data-testid="profile-section-rower-appearance"
    aria-labelledby="profile-rower-appearance"
  >
    <h2 id="profile-rower-appearance" class="profile-section__title">Your rower</h2>
    <p class="profile-section__hint">Your choices apply to your next row.</p>
    <RowerAppearancePicker
      appearance={rowerAppearance.appearance}
      onChange={rowerAppearance.setSlot.bind(rowerAppearance)}
      crew={crew.preference}
      onCrewChange={(preference) => crew.setPreference(preference)}
      puppet={puppetRows}
      onKit={(colours) => rowerAppearance.apply(colours)}
    />
  </section>

  <section
    class="profile-section"
    data-testid="profile-section-preferences"
    aria-labelledby="profile-preferences"
  >
    <h2 id="profile-preferences" class="profile-section__title">Preferences</h2>
    <label
      class="profile-preference"
      data-testid="profile-preference-c2-push"
    >
      <input
        type="checkbox"
        checked={c2PushEnabled}
        disabled={!c2User}
        onchange={toggleC2Push}
      />
      <span>
        Also push my rows to Concept2 Logbook when I save.
        {#if !c2User}
          <span class="profile-preference__hint">
            Link your Concept2 account above to enable this.
          </span>
        {/if}
      </span>
    </label>
    <label class="profile-preference" data-testid="profile-preference-strava-push">
      <input type="checkbox" checked={stravaPushEnabled} disabled={!stravaUser} onchange={toggleStravaPush} />
      <span>
        Post every finished row to Strava automatically.
        {#if !stravaUser}
          <span class="profile-preference__hint">Link your Strava account above to enable this.</span>
        {:else}
          <span class="profile-preference__hint">Applies on every device you sign in on. Demo and guest rows are never posted.</span>
        {/if}
      </span>
    </label>
    <label
      class="profile-preference"
      data-testid="profile-preference-game-telemetry"
    >
      <input
        type="checkbox"
        checked={gameTelemetryEnabled}
        onchange={toggleGameTelemetry}
      />
      <span>
        Share anonymous session summaries with VirtualRow.
        <span class="profile-preference__hint">
          Route, duration, player count, device and outcome only — no PII, no strokes,
          no IP. Helps us see what's being used; turn off any time.
        </span>
      </span>
    </label>
    {#if onOpenSettings}
      <!-- #1523 FR7 — tiles, spoken cues, graphics and the rest live in the gear panel. -->
      <button type="button" class="linked-account__action" data-testid="profile-row-screen-settings" onclick={onOpenSettings}>
        Row screen settings
      </button>
    {/if}
  </section>
</main>
