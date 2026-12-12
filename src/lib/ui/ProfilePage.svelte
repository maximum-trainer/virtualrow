<!--
  Profile page (#777). The home for settings that belong to the athlete rather
  than to one row: linked accounts, the rower's appearance (moved off the Row
  screen) and a reserved Preferences section for what comes next. Everything
  here reads and writes the same stores the Row screen used, so nothing new is
  persisted (FR9) and the engine is untouched (FR10).
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { getAuth } from './authContext';
  import { CrewPreferenceStore } from './useCrewPreference.svelte';
  import { RowerAppearanceStore } from './useRowerAppearance.svelte';
  import RowerAppearancePicker from './RowerAppearancePicker.svelte';
  import { getC2AuthService, type C2AuthService, type C2User } from '../adapters/c2AuthService';
  import { authService } from '../adapters/authService';
  import { c2PushPreferenceStore, type C2PushPreferenceStore } from '../adapters/c2PushPreferenceStore';
  import {
    gameTelemetryPreferenceStore,
    type GameTelemetryPreferenceStore,
  } from '../adapters/gameSessionTelemetryPreferenceStore';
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
  }

  let {
    backHref = '/',
    crew = new CrewPreferenceStore(),
    rowerAppearance = new RowerAppearanceStore(),
    c2Service = getC2AuthService(() => authService.getAccessToken()),
    c2Pref = c2PushPreferenceStore,
    gameTelemetryPref = gameTelemetryPreferenceStore,
  }: Props = $props();

  const auth = getAuth();
  let loginError = $state<string | null>(null);
  // svelte-ignore state_referenced_locally
  let c2User = $state<C2User | null>(c2Service.getUser());
  let c2Error = $state<string | null>(null);
  let c2Busy = $state(false);
  // svelte-ignore state_referenced_locally
  let c2PushEnabled = $state(c2Pref.isEnabled());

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

  // svelte-ignore state_referenced_locally
  let gameTelemetryEnabled = $state(gameTelemetryPref.isEnabled());

  function toggleGameTelemetry(event: Event) {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    gameTelemetryPref.setEnabled(checked);
    gameTelemetryEnabled = checked;
  }
</script>

<section class="profile-page" data-testid="profile-page" aria-labelledby="profile-heading">
  <header class="profile-page__header">
    <a class="profile-page__back" href={backHref}>← Back to Row</a>
    <h1 id="profile-heading" class="profile-page__title">Profile</h1>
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
      <li class="linked-account linked-account--placeholder" data-testid="linked-account-strava">
        <div class="linked-account__info">
          <span class="linked-account__name">Strava</span>
          <span class="linked-account__status">Coming soon.</span>
        </div>
        <button type="button" class="linked-account__action" disabled>Connect Strava</button>
      </li>
    </ul>
  </section>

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
    <p class="profile-section__hint">
      Units, default route and other preferences will land here.
    </p>
  </section>
</section>
