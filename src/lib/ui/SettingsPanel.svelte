<!--
  SettingsPanel (issue #473, ported to Svelte for #542 P1). The Settings
  surface reached from the header gear button. Phase 1 ships one section —
  Diagnostics — with the crash-reports opt-out (default on, D3=b) and an
  expandable "What's in a report?" listing the FR4 fields and FR6 redaction.
  Subscribes to the preference store so an external toggle updates live (AC8).
  DOM, class names, ids and copy kept verbatim vs the pre-#542 component so the
  Playwright settings selectors keep resolving.
-->
<script lang="ts">
  import type { CrashReportsPreferencePort } from '../ports';
  import { crashReportsPreferenceStore as defaultStore } from '../adapters/crashReportsPreferenceStore';
  import { spokenCuesPreferenceStore } from '../adapters/spokenCuesPreferenceStore';
  import { spokenCuesService } from '../adapters/spokenCuesService';
  import { forceCurvePanelPreferenceStore } from '../adapters/forceCurvePanelPreferenceStore';
  import { forceCurveCapturePreferenceStore } from '../adapters/forceCurveCapturePreferenceStore';
  import { presenceOptInStore as defaultPresenceOptIn, type PresenceOptInStore } from '../adapters/presenceOptInStore';
  import { presenceNameStore as defaultPresenceName, type PresenceNameStore } from '../adapters/presenceNameStore';
  import { GUEST_NAME, isValidHandle, presenceDisplayName, profileShortName, type PresenceNameMode } from '../domain/presenceName';
  import HudTilePicker from './HudTilePicker.svelte';
  import { hudLayoutPreferenceStore as defaultHudLayout, type HudLayoutPreferenceStore } from '../adapters/hudLayoutPreferenceStore';
  import { LANDSCAPE_CREDITS_FULL } from '../adapters/landscapeService';
  import GraphicsQualityPicker from './GraphicsQualityPicker.svelte';
  import type { GraphicsQuality } from './graphicsQuality.svelte';
  import { autoTierStatus, clearAutoTier, readAutoTierEntry } from '../adapters/autoTierStore';
  import { WIDE_HUD_MIN_PX, rowViewOf, type RowView } from './rowHudPlan';
  import { heartRateProfileStore as defaultHeartRate, type HeartRateProfileStore } from '../adapters/heartRateProfileStore';
  import { MAX_HR_RANGE, WEIGHT_KG_RANGE, isValidZones, type BodySex, type HeartRateProfile, type TrainingLevel } from '../domain/heartRateZones';
  import './SettingsPanel.css';

  interface Props {
    isOpen: boolean;
    onClose: () => void;
    /** The preference store; defaults to the production singleton. */
    crashReportsPreferenceStore?: CrashReportsPreferencePort;
    /**
     * The signed-in intervals.icu athlete id, when there is one. Passed
     * through so the "What's in a report?" list can tell the rower whether
     * their athlete id is attached (D2=b), without the panel knowing auth.
     */
    intervalsIcuAthleteId: string | null;
    /** #1416 (RR-18) FR3 — the "show me to other rowers" setting; defaults to the app's store. */
    presenceOptInStore?: Pick<PresenceOptInStore, 'isEnabled' | 'setEnabled' | 'subscribe'>;
    /** #1419 (RR-21) FR1 — the name others see on a free row; defaults to the app's store. */
    presenceNameStore?: Pick<PresenceNameStore, 'get' | 'set' | 'subscribe'>;
    /** #1419 FR1 — the signed-in profile's name, for the "first name and initial" choice. */
    profileName?: string | null;
    /** #1523 (UX-15) FR1 — the graphics choice, so a rower on the live site can lower it. */
    graphics?: { quality: GraphicsQuality; setQuality: (quality: GraphicsQuality) => void } | undefined;
    /** #1523 FR7 — where Preferences (rower, boat and accounts) lives. */
    preferencesHref?: string | undefined;
    /** #1605 FR1 — where the row view is kept; defaults to the app's HUD layout store. */
    hudLayoutStore?: Pick<HudLayoutPreferenceStore, 'get' | 'setView' | 'subscribe'>;
    /** #1610 — the max heart rate the zones fall back to. */
    heartRateStore?: Pick<HeartRateProfileStore, 'get' | 'set' | 'subscribe'>;
  }

  let {
    isOpen,
    onClose,
    crashReportsPreferenceStore = defaultStore,
    intervalsIcuAthleteId,
    presenceOptInStore = defaultPresenceOptIn,
    presenceNameStore = defaultPresenceName,
    profileName = null,
    graphics = undefined,
    preferencesHref = undefined,
    hudLayoutStore = defaultHudLayout,
    heartRateStore = defaultHeartRate,
  }: Props = $props();

  const DIAGNOSTICS_LIST_ID = 'settings-diagnostics-explain';

  // svelte-ignore state_referenced_locally
  let enabled = $state(crashReportsPreferenceStore.isEnabled());
  let whatsInExpanded = $state(false);
  // #1138 FR2 — the laptop tiles open on a laptop-wide screen; on a phone they
  // wait behind a button so the phone's own picker is the one in view.
  let laptopTilesOpen = $state(
    typeof window !== 'undefined' && window.innerWidth >= WIDE_HUD_MIN_PX,
  );

  // #1603 FR1 — the tier Auto picked, re-read each time the panel opens (a row
  // may have measured or stepped it down since).
  let autoStatus = $state(autoTierStatus(readAutoTierEntry()));
  $effect(() => {
    if (isOpen) autoStatus = autoTierStatus(readAutoTierEntry());
  });
  // #1603 FR2 — forget the measured tier; the next row on Auto measures again.
  function recheckDevice() {
    clearAutoTier();
    autoStatus = autoTierStatus(null);
  }

  // #1605 FR1 — Immersive (the default) or Classic.
  // svelte-ignore state_referenced_locally
  // #1610 FR1, FR3 — heart-rate zones: intervals.icu's, else the max heart rate here.
  let heartRate = $state<HeartRateProfile>(heartRateStore.get());
  $effect(() => heartRateStore.subscribe((next) => (heartRate = next)));
  const icuZones = $derived(heartRate.zones !== null && isValidZones(heartRate.zones));
  const setMaxHr = (raw: string): void => {
    const n = Number(raw);
    heartRateStore.set({ maxHr: raw.trim() === '' || !Number.isFinite(n) ? null : Math.round(n) });
  };
  // #1761 D3 — body inputs for the VO2max estimate; intervals.icu's weight wins when it has one.
  const setWeight = (raw: string): void => {
    const n = Number(raw);
    heartRateStore.set({ weightKg: raw.trim() === '' || !Number.isFinite(n) ? null : n });
  };
  const setSex = (raw: string): void => {
    const sex: BodySex | null = raw === 'M' || raw === 'F' ? raw : null;
    heartRateStore.set({ sex });
  };
  const setTrainingLevel = (raw: string): void => {
    const trainingLevel: TrainingLevel = raw === 'high' ? 'high' : 'low';
    heartRateStore.set({ trainingLevel });
  };
  let rowView = $state<RowView>(rowViewOf(hudLayoutStore.get()));
  $effect(() => hudLayoutStore.subscribe((next) => (rowView = rowViewOf(next))));
  function setRowView(next: RowView) {
    rowView = next;
    hudLayoutStore.setView(next);
  }

  // Keep the UI in step with external writes (AC8).
  $effect(() => crashReportsPreferenceStore.subscribe((next) => (enabled = next)));

  function handleToggle(next: boolean) {
    enabled = next;
    crashReportsPreferenceStore.setEnabled(next);
  }

  // #1416 (RR-18) FR3 — show me to other rowers on my route (default off).
  // A guest has no one to be shown as, so the switch waits for a sign-in.
  // svelte-ignore state_referenced_locally
  let presenceEnabled = $state(presenceOptInStore.isEnabled());
  $effect(() => presenceOptInStore.subscribe((next) => (presenceEnabled = next)));
  const signedIn = $derived(intervalsIcuAthleteId !== null);

  function handlePresenceToggle(next: boolean) {
    presenceEnabled = next;
    presenceOptInStore.setEnabled(next);
  }

  // #1419 (RR-21) FR1 — the name others see: a typed handle by default
  // (maintainer 12-15), "Guest" until one is typed; or the profile's first name and
  // initial; or Guest.
  // svelte-ignore state_referenced_locally
  let presenceName = $state(presenceNameStore.get());
  $effect(() => presenceNameStore.subscribe((next) => (presenceName = next)));
  const profileShort = $derived(profileShortName(profileName));
  const shownName = $derived(presenceDisplayName(presenceName, profileName) ?? GUEST_NAME);
  const handleInvalid = $derived(
    presenceName.mode === 'handle' && presenceName.handle.trim().length > 0 && !isValidHandle(presenceName.handle),
  );

  function setPresenceNameMode(mode: PresenceNameMode) {
    presenceName = { ...presenceName, mode };
    presenceNameStore.set(presenceName);
  }

  function setPresenceHandle(handle: string) {
    presenceName = { ...presenceName, handle };
    presenceNameStore.set(presenceName);
  }

  // #1138 — spoken-cue toggle. Default off (FR4). The service is silent until
  // the rower flips the switch, and the switch is the gesture a browser needs
  // before SpeechSynthesis will say anything.
  // svelte-ignore state_referenced_locally
  let spokenCuesEnabled = $state(spokenCuesPreferenceStore.isEnabled());
  // svelte-ignore state_referenced_locally
  let spokenCuesVoice = $state(spokenCuesPreferenceStore.getVoiceUri());
  let voices = $state<ReturnType<typeof spokenCuesService.listVoices>>([]);

  $effect(() => spokenCuesPreferenceStore.subscribe((next) => (spokenCuesEnabled = next)));
  $effect(() => spokenCuesPreferenceStore.subscribeVoice((next) => (spokenCuesVoice = next)));

  $effect(() => {
    // Voices are loaded asynchronously on every browser we care about.
    voices = spokenCuesService.listVoices();
    const synth = (globalThis as unknown as { speechSynthesis?: { onvoiceschanged: unknown } })
      .speechSynthesis;
    if (!synth) return;
    const handler = () => {
      voices = spokenCuesService.listVoices();
    };
    (synth as unknown as { onvoiceschanged: (() => void) | null }).onvoiceschanged = handler;
    return () => {
      (synth as unknown as { onvoiceschanged: (() => void) | null }).onvoiceschanged = null;
    };
  });

  function handleSpokenCuesToggle(next: boolean) {
    spokenCuesEnabled = next;
    spokenCuesPreferenceStore.setEnabled(next);
    if (next) {
      // A browser will not let SpeechSynthesis say the first thing without a
      // gesture; the toggle is that gesture, and a sample tells the rower the
      // voice is working.
      spokenCuesService.speak('Spoken cues on');
    } else {
      spokenCuesService.cancel();
    }
  }

  // #1137 FR2 — the live force curve shows on wide screens by default; on a
  // phone it takes room the tiles need, so it waits for the rower (maintainer 12-12).
  let forceCurveOnPhones = $state(forceCurvePanelPreferenceStore.showOnPhones());
  $effect(() => forceCurvePanelPreferenceStore.subscribe((next) => (forceCurveOnPhones = next)));

  function handleForceCurveToggle(next: boolean) {
    forceCurveOnPhones = next;
    forceCurvePanelPreferenceStore.setShowOnPhones(next);
  }

  // #1109 D5 — force-curve recording is on by default (maintainer 12-12).
  let forceCurveCapture = $state(forceCurveCapturePreferenceStore.get());
  $effect(() => forceCurveCapturePreferenceStore.subscribe((next) => (forceCurveCapture = next)));

  function handleForceCurveCaptureToggle(next: boolean) {
    forceCurveCapture = next;
    forceCurveCapturePreferenceStore.set(next);
  }

  function handleVoiceChange(uri: string) {
    const next = uri === '' ? null : uri;
    spokenCuesVoice = next;
    spokenCuesPreferenceStore.setVoiceUri(next);
    spokenCuesService.setVoice(next);
  }
</script>

{#if isOpen}
  <div class="settings-panel-backdrop" role="presentation" onclick={onClose}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
    <aside
      class="settings-panel"
      role="dialog"
      aria-labelledby="settings-panel-title"
      aria-modal="true"
      onclick={(e) => e.stopPropagation()}
    >
      <header class="settings-panel-header">
        <h2 id="settings-panel-title">Settings</h2>
        <button type="button" class="settings-close-btn" onclick={onClose} aria-label="Close settings">
          ✕
        </button>
      </header>

      <!-- #1416 (RR-18) FR3 — live presence on a free row (default off). -->
      <section class="settings-section" aria-labelledby="settings-presence-title">
        <h3 id="settings-presence-title">Row with others</h3>
        <label class="settings-toggle-row">
          <input
            type="checkbox"
            data-testid="settings-presence"
            checked={signedIn && presenceEnabled}
            disabled={!signedIn}
            onchange={(e) => handlePresenceToggle(e.currentTarget.checked)}
          />
          <span class="settings-toggle-label">Show me to other rowers on my route</span>
        </label>
        {#if signedIn}
          <p class="settings-helper">
            While you row, rowers on the same route see your position, speed,
            stroke rate, kit and display name.
          </p>
          <fieldset class="settings-presence-name" data-testid="settings-presence-name">
            <legend>Name others see</legend>
            <label class="settings-toggle-row">
              <input
                type="radio"
                name="presence-name-mode"
                value="handle"
                data-testid="settings-presence-name-handle"
                checked={presenceName.mode === 'handle'}
                onchange={() => setPresenceNameMode('handle')}
              />
              <span class="settings-toggle-label">A name I type</span>
            </label>
            {#if presenceName.mode === 'handle'}
              <input
                type="text"
                class="settings-presence-handle"
                data-testid="settings-presence-handle"
                aria-label="Your name on the water"
                placeholder="3 to 20 letters, digits, spaces, - or _"
                maxlength="20"
                value={presenceName.handle}
                oninput={(e) => setPresenceHandle(e.currentTarget.value)}
              />
              {#if handleInvalid}
                <p class="settings-helper" data-testid="settings-presence-handle-invalid">
                  Use 3 to 20 letters, digits, spaces, - or _. Until then you show as Guest.
                </p>
              {/if}
            {/if}
            {#if profileShort}
              <label class="settings-toggle-row">
                <input
                  type="radio"
                  name="presence-name-mode"
                  value="profile"
                  data-testid="settings-presence-name-profile"
                  checked={presenceName.mode === 'profile'}
                  onchange={() => setPresenceNameMode('profile')}
                />
                <span class="settings-toggle-label">My profile name ({profileShort})</span>
              </label>
            {/if}
            <label class="settings-toggle-row">
              <input
                type="radio"
                name="presence-name-mode"
                value="anonymous"
                data-testid="settings-presence-name-anonymous"
                checked={presenceName.mode === 'anonymous'}
                onchange={() => setPresenceNameMode('anonymous')}
              />
              <span class="settings-toggle-label">Anonymous (Guest)</span>
            </label>
            <p class="settings-helper" data-testid="settings-presence-shown-as">Others see you as {shownName}.</p>
          </fieldset>
        {:else}
          <p class="settings-helper" data-testid="settings-presence-signed-out">Sign in to row with others.</p>
        {/if}
      </section>

      <!-- #1523 (UX-15) FR2 — what the row screen shows and says. -->
      <section class="settings-section" aria-labelledby="settings-row-screen-title">
        <h3 id="settings-row-screen-title">Row screen</h3>
        <!-- #1605 FR1 — the row view. -->
        <fieldset class="settings-subsection" data-testid="settings-row-view">
          <legend>Row view</legend>
          <label class="settings-toggle-row">
            <input
              type="radio"
              name="row-view"
              value="immersive"
              data-testid="settings-row-view-immersive"
              checked={rowView === 'immersive'}
              onchange={() => setRowView('immersive')}
            />
            <span class="settings-toggle-label">Immersive: the scene fills the screen, buttons fade when idle</span>
          </label>
          <label class="settings-toggle-row">
            <input
              type="radio"
              name="row-view"
              value="classic"
              data-testid="settings-row-view-classic"
              checked={rowView === 'classic'}
              onchange={() => setRowView('classic')}
            />
            <span class="settings-toggle-label">Classic: the scene in a card, numbers on panels</span>
          </label>
        </fieldset>
        <!-- #1251 D1 — the rower picks the phone tiles (#1138's narrow layout). -->
        <section class="settings-subsection" aria-labelledby="settings-phone-tiles-title">
          <h4 id="settings-phone-tiles-title">Phone tiles</h4>
          <HudTilePicker />
        </section>

        <!-- #1138 FR2 — the rower picks the laptop tiles (the wide layout). -->
        <section class="settings-subsection" aria-labelledby="settings-laptop-tiles-title">
          <h4 id="settings-laptop-tiles-title">Laptop tiles</h4>
          {#if laptopTilesOpen}
            <HudTilePicker size="wide" />
          {:else}
            <button
              type="button"
              class="settings-explain-toggle"
              aria-expanded="false"
              onclick={() => (laptopTilesOpen = true)}
            >
              Choose the laptop tiles
            </button>
          {/if}
        </section>

        <!-- #1138 — spoken cues (default off). -->
        <section class="settings-subsection" aria-labelledby="settings-cues-title">
          <h4 id="settings-cues-title">Spoken cues</h4>
          <label class="settings-toggle-row">
            <input
              type="checkbox"
              checked={spokenCuesEnabled}
              onchange={(e) => handleSpokenCuesToggle(e.currentTarget.checked)}
            />
            <span class="settings-toggle-label">Call out splits and intervals</span>
          </label>
          <p class="settings-helper">
            Your browser reads out each 500 m split, interval starts and ends,
            and a start call.
          </p>
          {#if spokenCuesEnabled && voices.length > 0}
            <label class="settings-helper" for="settings-cues-voice">
              Voice
              <select
                id="settings-cues-voice"
                value={spokenCuesVoice ?? ''}
                onchange={(e) => handleVoiceChange(e.currentTarget.value)}
              >
                <option value="">Browser default</option>
                {#each voices as voice (voice.uri)}
                  <option value={voice.uri}>{voice.name} ({voice.lang})</option>
                {/each}
              </select>
            </label>
          {/if}
        </section>

        <!-- #1610 — heart-rate zones for the HR tile. -->
        <section class="settings-subsection" aria-labelledby="settings-hr-zones-title" data-testid="settings-hr-zones">
          <h4 id="settings-hr-zones-title">Heart rate and body</h4>
          <label class="settings-field-row">
            <span>Max heart rate (bpm)</span>
            <input
              type="number"
              inputmode="numeric"
              min={MAX_HR_RANGE.min}
              max={MAX_HR_RANGE.max}
              data-testid="settings-max-hr"
              value={heartRate.maxHr ?? ''}
              onchange={(e) => setMaxHr(e.currentTarget.value)}
            />
          </label>
          {#if icuZones}
            <p class="settings-helper" data-testid="settings-hr-zones-source">Using your rowing zones from intervals.icu.</p>
          {:else if heartRate.maxHr !== null}
            <p class="settings-helper" data-testid="settings-hr-zones-source">Five zones from your max heart rate.</p>
          {:else}
            <p class="settings-helper" data-testid="settings-hr-zones-hint">No heart-rate zones yet: set your max heart rate here, or rowing zones in intervals.icu.</p>
          {/if}
          <label class="settings-field-row">
            <span>Weight (kg)</span>
            <input
              type="number"
              inputmode="decimal"
              step="0.1"
              min={WEIGHT_KG_RANGE.min}
              max={WEIGHT_KG_RANGE.max}
              data-testid="settings-weight"
              value={heartRate.weightKg ?? ''}
              onchange={(e) => setWeight(e.currentTarget.value)}
            />
          </label>
          <label class="settings-field-row">
            <span>Sex</span>
            <select data-testid="settings-sex" value={heartRate.sex ?? ''} onchange={(e) => setSex(e.currentTarget.value)}>
              <option value="">Not set</option>
              <option value="F">Female</option>
              <option value="M">Male</option>
            </select>
          </label>
          <label class="settings-field-row">
            <span>Training level</span>
            <select data-testid="settings-training-level" value={heartRate.trainingLevel ?? 'low'} onchange={(e) => setTrainingLevel(e.currentTarget.value)}>
              <option value="low">Not highly trained</option>
              <option value="high">Highly trained (rowing 4+ days a week for years)</option>
            </select>
          </label>
          <p class="settings-helper" data-testid="settings-body-helper">
            Used for your VO2max estimate on rows of 2 km or more. Your latest weight in intervals.icu is used when there is one.
          </p>
        </section>

        <!-- #1137 FR2 — live PM5 force curve on a phone (opt-in). -->
        <section class="settings-subsection" aria-labelledby="settings-force-curve-title">
          <h4 id="settings-force-curve-title">Force curve</h4>
          <label class="settings-toggle-row">
            <input
              type="checkbox"
              data-testid="settings-force-curve-phones"
              checked={forceCurveOnPhones}
              onchange={(e) => handleForceCurveToggle(e.currentTarget.checked)}
            />
            <span class="settings-toggle-label">Show the force curve on a phone</span>
          </label>
          <p class="settings-helper">
            A Concept2 PM5 sends the shape of every stroke. On a laptop the curve
            shows during the row; on a phone it takes the room the tiles need, so
            it is off until you turn it on.
          </p>
          <label class="settings-toggle-row">
            <input
              type="checkbox"
              data-testid="settings-force-curve-capture"
              checked={forceCurveCapture}
              onchange={(e) => handleForceCurveCaptureToggle(e.currentTarget.checked)}
            />
            <span class="settings-toggle-label">Record force curves</span>
          </label>
          <p class="settings-helper">
            Keeps every stroke's curve with the row for the Force analysis in the
            summary and in the FIT file (a few kilobytes per row). Off, nothing is
            kept and the PM5 is not asked for curves.
          </p>
        </section>
      </section>

      {#if graphics}
        <!-- #1523 (UX-15) FR1 — the quality picker, also in the production build. -->
        <section class="settings-section" aria-labelledby="settings-graphics-title" data-testid="settings-graphics">
          <h3 id="settings-graphics-title">Graphics</h3>
          <GraphicsQualityPicker quality={graphics.quality} onChange={graphics.setQuality} {autoStatus} onRecheck={recheckDevice} />
          <p class="settings-helper">Auto picks for this device. Choose a lower level if rows stutter.</p>
        </section>
      {/if}

      <section class="settings-section" aria-labelledby="settings-diagnostics-title">
        <h3 id="settings-diagnostics-title">Diagnostics</h3>
        <label class="settings-toggle-row">
          <input
            type="checkbox"
            checked={enabled}
            onchange={(e) => handleToggle(e.currentTarget.checked)}
          />
          <span class="settings-toggle-label">Send crash reports to help us fix bugs</span>
        </label>
        <p class="settings-helper">
          When VirtualRow crashes, a one-time anonymous report is sent to the
          maintainers so the bug can be found and fixed.
        </p>
        <button
          type="button"
          class="settings-explain-toggle"
          aria-expanded={whatsInExpanded}
          aria-controls={DIAGNOSTICS_LIST_ID}
          onclick={() => (whatsInExpanded = !whatsInExpanded)}
        >
          {whatsInExpanded ? 'Hide' : "What's in a report?"}
        </button>
        {#if whatsInExpanded}
          <ul id={DIAGNOSTICS_LIST_ID} class="settings-explain-list">
            <li>An opaque browser-profile id (not your name, not your email).</li>
            <li>The deploy's build SHA so we can map the crash to code.</li>
            <li>Your browser, viewport size and graphics tier.</li>
            <li>A short error summary (message + first stack frame).</li>
            <li>The last few minutes of scene telemetry (frames, context events).</li>
            {#if intervalsIcuAthleteId}
              <li>
                Your intervals.icu athlete id ({intervalsIcuAthleteId}) — a number only,
                no name, no token.
              </li>
            {:else}
              <li>No account identifier (you are not signed in).</li>
            {/if}
            <li>
              Tokens, email addresses and coordinates are stripped before the
              report leaves your browser.
            </li>
          </ul>
        {/if}
      </section>

      <!-- #1524 (UX-16) FR4 — the minimap shows "© OSM · Copernicus"; the full credits are here. -->
      <p class="settings-helper" data-testid="settings-map-credits">
        Map credits: {LANDSCAPE_CREDITS_FULL.join(' · ')}.
      </p>

      {#if preferencesHref}
        <!-- #1523 FR7 — the rest of the per-rower choices. -->
        <p class="settings-helper">
          <a href={preferencesHref} data-testid="settings-preferences-link" onclick={onClose}>Rower, boat and accounts</a>
        </p>
      {/if}
    </aside>
  </div>
{/if}
