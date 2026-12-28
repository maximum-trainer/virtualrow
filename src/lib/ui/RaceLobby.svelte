<!--
  RaceLobby (#1143, RV-24). Create a regatta or head race on the route you
  have picked (maintainer 12-12: any route), share its link, join it (signed-in
  rowers only; the masters category is picked here when handicaps are on),
  and, as host, call the start. Once "Go" is set, `onRide` takes everyone to
  the row screen, where the start is called on server time. #1403 (RR-06) —
  only while the race is on and the rower's crew is not done; a finished or
  abandoned race, a crew that is done and a host who did not enter see the
  results table (or the live order) instead.
-->
<script lang="ts">
  import { MASTERS_CATEGORIES, categoryForBirthYear, categoryLabel, mixesClasses, type MastersCategory, type ScullClass } from '../domain/mastersHandicap';
  import { RACE_DEFAULT_METRES, MAX_LANES } from '../domain/race';
  import { raceKindLabel, type RaceKind } from '../adapters/raceApiClient';
  import type { PresenceAppearance } from '../adapters/presenceService';
  import type { RaceStore } from './raceStore.svelte';
  import RaceResults from './RaceResults.svelte';
  import SignInPrompt from './SignInPrompt.svelte';
  import { roundLabel, type OpenEvent } from '../adapters/regattaEventClient';
  import { crewLabel, distancePresets, raceNextStep, shareLink } from './racePages';
  import { PRACTICE_LEVEL_LABELS, practicePaceS500, type PracticeInput, type PracticeLevel } from './practiceRace';
  import { formatRaceTime } from '../domain/race';

  interface Props {
    /** #1515 (UX-07) FR1 — the header's sign-in, from the page. */
    onSignIn?: (() => void) | undefined;
    store: RaceStore;
    signedIn: boolean;
    /** The route the rower has picked on the Routes screen, if any. */
    route: { id: string; name: string; lengthM?: number | undefined } | null;
    /** The race id from the link, if the rower followed one. */
    raceId: string | null;
    /** Where the race link points (this page, with ?id=). */
    linkFor: (raceId: string) => string;
    defaultName: string;
    onRide: () => void;
    onPickRoute: () => void;
    /**
     * #1404 (RR-07) FR4 — how many regatta lanes fit the picked route over a
     * course of this length (the narrow water); absent: six.
     */
    lanesFor?: ((distanceM: number) => number) | undefined;
    /** #1403 FR6 — open another race (the one "Row it again" made, or the one announced). */
    onOpenRace?: ((raceId: string) => void) | undefined;
    /** #1514 (UX-06) FR4 — back to my row's summary from the results, when it was rowed here. */
    onMyRow?: (() => void) | null | undefined;
    /** #1525 (UX-17) FR3 — my 500 m splits for this race, when it was rowed here. */
    mySplits?: readonly { readonly meters: number; readonly paceSPer500: number }[] | null | undefined;
    /** #1526 (UX-18) FR1 — public regatta events open for entries, listed with the open races. */
    openEvents?: readonly OpenEvent[] | undefined;
    /** #1431 (RR-15b) — open a regatta event (null: the event list page, to create one). */
    onOpenEvent?: ((eventId: string | null) => void) | undefined;
    /** #1432 (RR-15c) — where My races lives. */
    myRacesHref?: string | undefined;
    /** #1407 (RR-10) FR5 — my kit, crew and boat, so the others see me as I am. */
    appearance?: PresenceAppearance | undefined;
    /** #1413 (RR-16) FR5 — the rower's birth year, where their profile has it: suggests the category. */
    birthYear?: number | null | undefined;
    /** Clock for the category suggestion (the year-of-birth rule). */
    now?: (() => number) | undefined;
    /**
     * #1516 (UX-08) FR1 — start a practice race against bots on the picked
     * route, for guests and signed-in rowers. Left out, no practice form.
     */
    onPractice?: ((input: PracticeInput) => void) | undefined;
    /** #1516 FR1 — my pace in seconds per 500 m, where my rows give one. */
    myPaceS500?: number | null | undefined;
  }

  let { onSignIn, store, signedIn, route, raceId, linkFor, defaultName, onRide, onPickRoute, lanesFor, onOpenRace, onMyRow = null, mySplits = null, openEvents = [], onOpenEvent, myRacesHref, appearance, birthYear = null, now = () => Date.now(), onPractice, myPaceS500 = null }: Props =
    $props();

  let kind = $state<RaceKind>('regatta');
  let distanceM = $state(RACE_DEFAULT_METRES);
  let handicaps = $state(false);
  let displayName = $state('');
  let scullClass = $state<ScullClass>('M1x');
  let category = $state<MastersCategory>('A');
  let pursuit = $state(false);
  // #1430 (RR-15a) FR1, FR2 — listed publicly (link-only by default) and an optional start time.
  let listed = $state(false);
  let startAt = $state('');
  const scheduledAt = $derived(startAt ? new Date(startAt).getTime() : null);
  const startInPast = $derived(scheduledAt !== null && (!Number.isFinite(scheduledAt) || scheduledAt <= now()));
  // #1433 (RR-15d) FR2 — a time trial rowed one at a time, open for starts until the host's closing time.
  let solo = $state(false);
  let closesAt = $state('');
  const closesAtMs = $derived(kind === 'trial' && solo && closesAt ? new Date(closesAt).getTime() : null);
  const closeBad = $derived(
    kind === 'trial' && solo && (closesAtMs === null || !Number.isFinite(closesAtMs) || closesAtMs <= Math.max(now(), scheduledAt ?? 0)),
  );
  // #1413 FR5 — suggest the category from the profile's birth year (age reached this year), once.
  let suggested = false;
  $effect(() => {
    if (suggested || birthYear === null || !Number.isFinite(birthYear)) return;
    suggested = true;
    category = categoryForBirthYear(birthYear, now());
  });
  // #1413 FR4 — men against women: no allowance between classes (maintainer 12-14), said plainly.
  const mixedClasses = $derived(
    store.race?.handicaps === true &&
      mixesClasses([...store.crews.map((c) => c.scullClass), ...(store.entered ? [] : [scullClass])]),
  );
  // #1521 (UX-13) FR6 — "Link copied" for 3 s after a copy.
  let copied = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  // #1516 (UX-08) FR1 — the practice race's own choices.
  let practiceKind = $state<'regatta' | 'head'>('regatta');
  let practiceDistanceM = $state(500);
  let practiceLevel = $state<PracticeLevel>('even');
  const PRACTICE_LEVELS: readonly PracticeLevel[] = ['slower', 'even', 'faster'];
  // #1521 FR1 — calling the race off asks first.
  let confirmAbandon = $state(false);

  $effect(() => {
    if (raceId && signedIn && store.race?.id !== raceId) void store.load(raceId);
  });
  $effect(() => {
    if (store.race && signedIn) store.connect();
  });
  // #1430 FR3 — the open public races, when no race is open here.
  $effect(() => {
    if (signedIn && !raceId && !store.race && store.available) void store.loadOpenRaces();
  });
  // #1430 FR2 — the countdown to a scheduled start runs on the room's clock.
  $effect(() => {
    if (store.scheduledAtMs === null) return;
    const timer = setInterval(() => store.tick(), 1000);
    return () => clearInterval(timer);
  });
  const clock = (seconds: number): string => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const sec = String(seconds % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };
  const timeOf = (ms: number): string => new Date(ms).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  // Every crew still in the race goes to the water once the host has called the start (#1403 FR1).
  $effect(() => {
    if (store.state === 'racing' && store.entered && !store.myCrewDone) onRide();
  });
  const showResults = $derived(
    store.state === 'finished' || store.state === 'abandoned' || (store.state === 'racing' && (!store.entered || store.myCrewDone)),
  );

  // #1404 FR4 — a narrow river takes fewer regatta lanes; the race is capped there.
  const lanes = $derived(Math.min(MAX_LANES, lanesFor?.(distanceM) ?? MAX_LANES));
  // #1410 (RR-13) FR1 — the course must fit the route: offer the route's length instead.
  const routeMax = $derived(route?.lengthM !== undefined && route.lengthM >= 100 ? Math.floor(route.lengthM / 100) * 100 : null);
  const tooLong = $derived(routeMax !== null && distanceM > routeMax);
  // #1521 FR3 — standard distances and the whole course, beside the number box.
  const presets = $derived(distancePresets(routeMax));
  // #1521 FR7 — the rower's next step, in one line at the top.
  const nextStep = $derived(
    store.race
      ? raceNextStep({
          state: store.state ?? 'open',
          isHost: store.isHost,
          entered: store.entered,
          myReady: store.mine?.ready === true,
          crews: store.crews.length,
          canStart: store.canStart,
        })
      : null,
  );
  const create = async () => {
    if (!route) return;
    if (tooLong || startInPast || closeBad) return;
    const capped = kind === 'regatta' && lanes < MAX_LANES ? { maxCrews: lanes } : {};
    const length = route.lengthM !== undefined && route.lengthM >= 100 ? { routeLengthM: Math.floor(route.lengthM) } : {};
    // #1413 FR3 — pursuit only for a handicapped regatta.
    const chase = handicaps && kind === 'regatta' && pursuit ? { pursuit: true } : {};
    const timing = scheduledAt !== null ? { scheduledAtMs: scheduledAt } : {};
    const closing = closesAtMs !== null ? { closesAtMs } : {};
    await store.create({ kind, routeId: route.id, routeName: route.name, distanceM, handicaps, ...(listed ? { public: true } : {}), ...capped, ...length, ...chase, ...timing, ...closing });
  };

  const join = async () => {
    await store.join({
      displayName: displayName.trim() || defaultName,
      ...(store.race?.handicaps ? { scullClass, category } : {}),
      ...(appearance ? { appearance } : {}),
    });
  };

  // #1521 FR6 — the phone's share sheet where there is one, else copy the link.
  const share = () => {
    if (!store.race) return;
    const nav = typeof navigator === 'undefined' ? null : navigator;
    void shareLink(linkFor(store.race.id), {
      share: nav && typeof nav.share === 'function' ? (data) => nav.share(data) : undefined,
      clipboard: nav?.clipboard,
    }).then((outcome) => {
      if (outcome !== 'copied') return;
      copied = true;
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => (copied = false), 3000);
    });
  };
</script>

<main class="race-lobby" data-testid="race-lobby">
  <!-- #1520 (UX-12) FR3 — a race in a regatta event leads back to its event. -->
  {#if store.race?.event && onOpenEvent}<button type="button" class="race-lobby-link" onclick={() => store.race?.event && onOpenEvent?.(store.race.event.id)} data-testid="back-to-event">← Event</button>{/if}
  <h1>Race</h1>
  {#if myRacesHref && signedIn}<a class="race-lobby-link" href={myRacesHref} data-testid="race-my-races">My races</a>{/if}
  {#if !store.available}
    <p class="race-lobby-note" data-testid="race-unavailable">Racing needs the VirtualRow server, which this build does not have.</p>
  {:else if !signedIn}
    <!-- #1515 (UX-07) FR1/FR3/FR4 — what racing is, the invitation, sign in, or practise alone. -->
    <SignInPrompt
      title={raceId ? 'You have been invited to a race' : 'Race other rowers'}
      lines={[
        'Row a regatta side by side or a head race against the clock with other rowers, each on their own machine.',
        'Sign in with intervals.icu to create or join a race; your row is saved there with your splits.',
      ]}
      testid="race-sign-in"
      onSignIn={() => onSignIn?.()}
    >
      {#if raceId}<p class="race-lobby-note" data-testid="race-invited">Sign in to see the race and join it; you come straight back here.</p>{/if}
      {#snippet after()}
        {#if onPractice}<p><a class="race-lobby-link" href="#race-practice" data-testid="race-try-practice">Try a practice race</a> against bots first, no sign-in needed.</p>{/if}
      {/snippet}
    </SignInPrompt>
  {:else if !store.race}
    {#if store.openRaces.length > 0 || openEvents.length > 0}
      <!-- #1430 FR3 — races other hosts have listed, with a Join button. -->
      <section class="race-lobby-open page-card" data-testid="race-open-list">
        <h2 class="page-card__title">Open races</h2>
        <ul>
          {#each openEvents as ev (ev.id)}
            <!-- #1526 (UX-18) FR1 — a regatta event taking entries. -->
            <li data-testid="event-open">
              <span>Regatta event: {ev.name} · {ev.distanceM.toLocaleString('en-GB')} m · {ev.routeName}</span>
              <span class="race-lobby-note">{ev.entries} of {ev.maxEntries} entered{ev.entriesCloseAtMs !== null ? ` · entries close ${timeOf(ev.entriesCloseAtMs)}` : ''}</span>
              <button type="button" class="btn btn-secondary" onclick={() => onOpenEvent?.(ev.id)} disabled={ev.entries >= ev.maxEntries} data-testid="event-open-enter">Enter</button>
            </li>
          {/each}
          {#each store.openRaces as open (open.id)}
            <li data-testid="race-open">
              <span>{raceKindLabel(open.kind)} · {open.distanceM.toLocaleString('en-GB')} m · {open.routeName}</span>
              <span class="race-lobby-note">{open.entries} of {open.maxCrews}{open.handicaps ? ' · handicaps' : ''}{open.scheduledAtMs !== null ? ` · starts ${timeOf(open.scheduledAtMs)}` : ''}</span>
              <button type="button" class="btn btn-secondary" onclick={() => onOpenRace?.(open.id)} disabled={open.entries >= open.maxCrews} data-testid="race-open-join">Join</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    <form class="race-lobby-form page-card" data-testid="race-create" onsubmit={(e) => (e.preventDefault(), void create())}>
      <h2 class="page-card__title">New race</h2>
      <p>
        Course:
        {#if route}
          <strong data-testid="race-route">{route.name}</strong>
          {#if routeMax !== null}<span class="race-lobby-note" data-testid="race-route-length">({routeMax.toLocaleString('en-GB')} m long)</span>{/if}
          <!-- #1521 FR2 — change the course: Routes in pick mode, then back here. -->
          · <button type="button" class="race-lobby-link" onclick={onPickRoute} data-testid="race-change-route">Change</button>
        {:else}
          <button type="button" class="race-lobby-link" onclick={onPickRoute}>pick a route first</button>
        {/if}
      </p>
      <fieldset>
        <legend>Format</legend>
        <label><input type="radio" bind:group={kind} value="regatta" data-testid="race-kind-regatta" /> Regatta: up to {MAX_LANES} lanes, side by side</label>
        <label><input type="radio" bind:group={kind} value="head" data-testid="race-kind-head" /> Head race: crews start 10 s apart, fastest time wins</label>
        <label><input type="radio" bind:group={kind} value="trial" data-testid="race-kind-trial" /> Time trial: against the clock alone, no other boats on your water</label>
      </fieldset>
      {#if kind === 'trial'}
        <!-- #1433 FR1, FR2 — all at once, or one at a time until a closing time. -->
        <label><input type="checkbox" bind:checked={solo} data-testid="race-trial-solo" /> One at a time: each crew starts when it is ready, until the closing time</label>
        {#if solo}
          <label>Closes at <input type="datetime-local" bind:value={closesAt} data-testid="race-closes-at" /></label>
          {#if closeBad}<p class="race-lobby-note" role="alert" data-testid="race-closes-bad">Pick a closing time in the future{scheduledAt !== null ? ', after the start' : ''}.</p>{/if}
        {/if}
      {/if}
      <div class="race-lobby-presets" role="group" aria-label="Distance">
        {#each presets as preset (preset.label)}
          <button
            type="button"
            class="btn btn-secondary"
            aria-pressed={preset.metres !== null && distanceM === preset.metres}
            disabled={preset.disabled || preset.metres === null}
            onclick={() => preset.metres !== null && (distanceM = preset.metres)}
            data-testid="race-distance-preset"
          >{preset.label}</button>
        {/each}
      </div>
      <label>Distance (m) <input type="number" min="100" max={routeMax ?? 42195} step="100" bind:value={distanceM} data-testid="race-distance" /></label>
      {#if tooLong && routeMax !== null}
        <p class="race-lobby-note" role="alert" data-testid="race-too-long">
          The route is only {routeMax.toLocaleString('en-GB')} m long.
          <button type="button" class="race-lobby-link" onclick={() => (distanceM = routeMax)} data-testid="race-use-route-length">Race {routeMax.toLocaleString('en-GB')} m</button>
        </p>
      {/if}
      {#if kind === 'regatta' && lanes < MAX_LANES}
        <p class="race-lobby-note" data-testid="race-lanes-note">This river takes {lanes} {lanes === 1 ? 'lane' : 'lanes'} over {distanceM.toLocaleString('en-GB')} m.</p>
      {/if}
      <label><input type="checkbox" bind:checked={handicaps} data-testid="race-handicaps" /> World Rowing masters handicaps</label>
      {#if handicaps && kind === 'regatta'}
        <label><input type="checkbox" bind:checked={pursuit} data-testid="race-pursuit" /> Pursuit start: the largest allowance starts first, so first across the line wins</label>
      {/if}
      <label><input type="checkbox" bind:checked={listed} data-testid="race-public" /> List it in the open races (otherwise only people with the link can join)</label>
      <label>Start at (optional) <input type="datetime-local" bind:value={startAt} data-testid="race-start-at" /></label>
      {#if startInPast}
        <p class="race-lobby-note" role="alert" data-testid="race-start-past">Pick a start time in the future.</p>
      {:else if scheduledAt !== null}
        <p class="race-lobby-note" data-testid="race-start-note">The race starts by itself at that time for the crews that are ready (at least two). Until then you can still start it by hand.</p>
      {/if}
      <button type="submit" class="btn btn-primary" disabled={!route || store.busy || tooLong || startInPast || closeBad} data-testid="race-create-submit">Create race</button>
    </form>
    {#if onOpenEvent}
      <!-- #1431 (RR-15b) — more than six crews race heats to a six-lane final. -->
      <p class="race-lobby-note">
        More than {MAX_LANES} crews?
        <button type="button" class="race-lobby-link" onclick={() => onOpenEvent(null)} data-testid="race-event-create">Run a regatta event with heats and a final</button>
      </p>
    {/if}
  {:else}
    {@const race = store.race}
    <div class="race-lobby-race page-card" data-testid="race-details">
      {#if nextStep}<p class="race-lobby-next" data-testid="race-next-step"><strong>{nextStep}</strong></p>{/if}
      <h2 class="page-card__title">{raceKindLabel(race.kind)} · {race.distanceM.toLocaleString('en-GB')} m · {race.routeName}</h2>
      {#if race.event}
        <!-- #1431 — a round of a regatta event: lanes were drawn with the round. -->
        {@const ev = race.event}
        <p class="race-lobby-note" data-testid="race-event-round">
          {roundLabel(ev.round, ev.index, ev.round === 'final' ? 1 : 2)} of a regatta event
          {#if onOpenEvent}· <button type="button" class="race-lobby-link" onclick={() => onOpenEvent(ev.id)} data-testid="race-event-open">see every round</button>{/if}
        </p>
      {/if}
      {#if race.handicaps}<p class="race-lobby-note">Handicaps: {race.handicapVersion}</p>{/if}
      {#if store.scheduledAtMs !== null && store.scheduledInSeconds !== null}
        <!-- #1430 FR2 — the room starts it itself at this time. -->
        <p class="race-lobby-countdown" role="timer" data-testid="race-scheduled">
          Starts {timeOf(store.scheduledAtMs)}, in <strong data-testid="race-scheduled-in">{clock(store.scheduledInSeconds)}</strong>
        </p>
      {/if}
      {#if store.notice?.kind === 'schedule-missed'}
        <p class="race-lobby-note" role="alert" data-testid="race-schedule-missed">
          {store.notice.readyCrews === 1 ? 'Only one crew was' : store.notice.readyCrews === 0 ? 'No crew was' : `Only ${store.notice.readyCrews} crews were`} ready at the start time, so the race did not start.
          {store.isHost ? 'Start it yourself once two crews are ready.' : 'The host can start it once two crews are ready.'}
        </p>
      {/if}
      <p class="race-lobby-row">
        <button type="button" class="btn btn-secondary" onclick={share} data-testid="race-copy-link">Share</button>
        {#if copied}<span class="race-lobby-note" role="status" data-testid="race-link-copied">Link copied</span>{/if}
      </p>
      {#if showResults}
        <!-- #1403 — the results table below lists the crews. -->
      {:else if store.crews.length > 0}
        <p class="race-lobby-note" data-testid="race-count">{store.crews.length} of {store.capacity} {race.kind === 'regatta' ? 'lanes' : 'places'}</p>
        <ol class="race-lobby-entries" data-testid="race-entries">
          {#each store.crews as entry (entry.id)}
            <li data-testid="race-entry">
              {#if store.colourOf(entry.id)}<span class="race-swatch" style="background: {store.colourOf(entry.id)};" data-testid="race-swatch" data-colour={store.colourOf(entry.id)} aria-hidden="true"></span>{/if}{crewLabel(entry.name, entry.mine)}{#if entry.id.startsWith('bot:')}<span class="badge race-lobby-chip badge-status--provisional" data-testid="race-entry-bot">bot</span>{/if}
              {#if entry.category}<span class="race-lobby-cat">{entry.scullClass} {entry.category}{store.allowanceOf(entry.id) ? ` · ${store.allowanceOf(entry.id)!.toFixed(1)} s` : ''}</span>{/if}
              {#if entry.connected !== null}
                <span class="badge race-lobby-chip {entry.connected ? 'badge-status--established' : 'badge-status--provisional'}" data-testid="race-entry-connected">
                  {entry.connected ? 'connected' : 'not connected'}
                </span>
              {/if}
              {#if entry.ready !== null && store.state === 'open'}
                <!-- #1411 (RR-14) FR1 — monitor connected and course loaded on the water. -->
                <span class="badge race-lobby-chip {entry.ready ? 'badge-status--established' : 'badge-status--provisional'}" data-testid="race-entry-ready">
                  {entry.ready ? 'ready' : 'not ready'}
                </span>
              {/if}
            </li>
          {/each}
        </ol>
      {:else}
        <p class="race-lobby-note" data-testid="race-no-entries">No crews yet.</p>
      {/if}
      {#if store.state === 'open' && !store.entered}
        <form class="race-lobby-form" data-testid="race-join" onsubmit={(e) => (e.preventDefault(), void join())}>
          <label>Name <input type="text" maxlength="40" placeholder={defaultName} bind:value={displayName} data-testid="race-name" /></label>
          {#if race.handicaps}
            <label>Boat
              <select bind:value={scullClass} data-testid="race-class">
                <option value="M1x">Men's single (M1x)</option>
                <option value="W1x">Women's single (W1x)</option>
              </select>
            </label>
            <label>Masters category
              <select bind:value={category} data-testid="race-category">
                {#each MASTERS_CATEGORIES as c (c)}
                  <option value={c}>{categoryLabel(c)}</option>
                {/each}
              </select>
            </label>
          {/if}
          <button type="submit" class="btn btn-primary" disabled={store.busy} data-testid="race-join-submit">Join race</button>
        </form>
      {/if}
      {#if mixedClasses}
        <p class="race-lobby-note" role="note" data-testid="race-mixed-classes">
          This race has men's and women's singles. Each sculler's allowance is against category A of their own class: no allowance is applied between the classes.
        </p>
      {/if}
      {#if race.kind === 'trial'}
        <!-- #1433 (RR-15d) FR1, FR2 — against the clock alone. -->
        <p class="race-lobby-note" data-testid="race-trial-note">
          Time trial: no other boat is drawn on your water and the fastest time from your own start wins.
          {#if store.closesAtMs !== null}One at a time: each crew starts when it is ready, until {timeOf(store.closesAtMs)}.{/if}
        </p>
      {/if}
      {#if race.handicaps && race.pursuit}
        <p class="race-lobby-note" data-testid="race-pursuit-note">Pursuit start: the largest allowance starts first and the others follow by the difference, so the first boat across the line wins.</p>
      {/if}
      {#if (store.state === 'open' && store.entered && store.mine?.ready !== true) || store.awaitingMyStart}
        <!-- #1411 FR1 — a crew is ready once it is on the water with its monitor on and the course loaded. -->
        <button type="button" class="btn btn-primary" onclick={onRide} data-testid="race-go-to-start">Go to the start</button>
        <p class="race-lobby-note">Your crew shows as ready once your monitor is connected and the course has loaded on the water.</p>
      {/if}
      {#if store.isHost && store.state === 'open'}
        <button type="button" class="btn btn-primary" disabled={!store.canStart} onclick={() => store.start()} data-testid="race-start">
          Start the race
        </button>
        {#if store.notReadyCrews.length > 0}
          <!-- #1411 FR2 — the host sees who is not ready; they do not start (DNS). -->
          <p class="race-lobby-note" role="status" data-testid="race-not-ready">
            Not ready: {store.notReadyCrews.map((c) => (c.mine ? `${c.name} (you)` : c.name)).join(', ')}.
            {#if store.closesAtMs !== null}
              They start on their own once they are ready, until the closing time.
            {:else}
              {store.canStart ? 'Start now and they do not start (DNS).' : race.kind === 'trial' ? 'One crew must be ready to start.' : 'Two crews must be ready to start.'}
            {/if}
          </p>
        {/if}
        <p class="race-lobby-note">Ten seconds to go to the start, then "Attention", then "Go" two to four seconds later on the server's clock. Rowing before "Go" is a false start: two and you are out.</p>
      {:else if store.state === 'open'}
        <p class="race-lobby-note" data-testid="race-waiting">Waiting for the host to start the race.</p>
      {/if}
      {#if store.isHost && store.state === 'racing' && store.goAtMs === null && store.started}
        <!-- #1411 FR7 — called back before "Go", no penalty. -->
        <button type="button" class="race-lobby-link" onclick={() => store.recall()} data-testid="race-recall">Call the crews back</button>
      {/if}
      {#if store.isHost && (store.state === 'open' || store.state === 'racing')}
        <!-- #1521 FR1 — a secondary button that asks first. -->
        {#if confirmAbandon}
          <p class="race-lobby-row" role="alertdialog" aria-label="Call the race off?" data-testid="race-abandon-ask">
            <span>Call the race off? Every crew stops where it is.</span>
            <button type="button" class="btn btn-activity-control--danger" onclick={() => ((confirmAbandon = false), store.abandon())} data-testid="race-abandon-confirm">Call it off</button>
            <button type="button" class="btn btn-secondary" onclick={() => (confirmAbandon = false)}>Keep the race</button>
          </p>
        {:else}
          <button type="button" class="btn btn-secondary" onclick={() => (confirmAbandon = true)} data-testid="race-abandon">Call the race off</button>
        {/if}
      {/if}
      {#if store.state === 'abandoned'}
        <p class="race-lobby-note" data-testid="race-abandoned">The host called this race off.</p>
      {/if}
      {#if showResults}
        <RaceResults {store} onOpen={(id) => onOpenRace?.(id)} {onMyRow} {mySplits} />
      {/if}
    </div>
  {/if}
  {#if !store.race && onPractice}
    <!-- #1516 (UX-08) FR1 — against bots, for anyone: learn the start and the race screen alone. -->
    <form id="race-practice" class="race-lobby-form page-card" data-testid="race-practice" onsubmit={(e) => (e.preventDefault(), route && onPractice({ kind: practiceKind, distanceM: Math.min(practiceDistanceM, routeMax ?? practiceDistanceM), level: practiceLevel, myPaceS500 }))}>
      <h2 class="page-card__title">Practice race</h2>
      <p class="race-lobby-note">Race five bot crews on your own, to learn the start, the race screen and the finish. Nothing is listed or kept.</p>
      {#if !route}
        <p><button type="button" class="race-lobby-link" onclick={onPickRoute}>pick a route first</button></p>
      {/if}
      <fieldset>
        <legend>Format</legend>
        <label><input type="radio" bind:group={practiceKind} value="regatta" data-testid="practice-kind-regatta" /> Regatta</label>
        <label><input type="radio" bind:group={practiceKind} value="head" data-testid="practice-kind-head" /> Head race</label>
      </fieldset>
      <div class="race-lobby-presets" role="group" aria-label="Practice distance">
        {#each presets as preset (preset.label)}
          <button
            type="button"
            class="btn btn-secondary"
            aria-pressed={preset.metres !== null && practiceDistanceM === preset.metres}
            disabled={preset.disabled || preset.metres === null}
            onclick={() => preset.metres !== null && (practiceDistanceM = preset.metres)}
            data-testid="practice-distance"
          >{preset.label}</button>
        {/each}
      </div>
      <fieldset>
        <legend>Opposition</legend>
        {#each PRACTICE_LEVELS as level (level)}
          <label><input type="radio" bind:group={practiceLevel} value={level} data-testid="practice-level-{level}" /> {PRACTICE_LEVEL_LABELS[level]} ({formatRaceTime(practicePaceS500(level, myPaceS500)).replace(/\.0$/, '')}/500 m)</label>
        {/each}
      </fieldset>
      <button type="submit" class="btn btn-primary" disabled={!route || store.busy} data-testid="practice-start">Start practice race</button>
    </form>
  {/if}
  {#if store.error}<p class="race-lobby-error" role="alert" data-testid="race-error">{store.error}</p>{/if}
</main>

<style>
  .race-lobby { max-width: 40rem; margin: 0 auto; padding: 1.5rem 1rem; display: flex; flex-direction: column; gap: 0.75rem; }
  .race-lobby-form { display: flex; flex-direction: column; gap: 0.6rem; }
  .race-lobby-form fieldset { display: flex; flex-direction: column; gap: 0.3rem; border: 1px solid var(--border-color, #2a2f36); border-radius: 8px; padding: 0.6rem 0.8rem; }
  .race-lobby-form input[type='number'], .race-lobby-form input[type='text'], .race-lobby-form select { margin-left: 0.4rem; min-height: 32px; }
  .race-lobby-note { opacity: 0.85; font-size: 0.9rem; margin: 0; }
  .race-lobby-error { color: #f87171; margin: 0; }
  .race-lobby-entries { margin: 0; padding-left: 1.4rem; }
  .race-lobby-cat { margin-left: 0.4rem; font-size: 0.8rem; opacity: 0.8; }
  .race-swatch { display: inline-block; width: 0.8em; height: 0.8em; margin-right: 0.4rem; border-radius: 2px; border: 1px solid rgba(0, 0, 0, 0.3); vertical-align: -0.05em; }
  .race-lobby-chip { margin-left: 0.4rem; }
  .race-lobby-presets { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .race-lobby-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 0; }
  .race-lobby-next { margin: 0; }
  .race-lobby-open ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.4rem; }
  .race-lobby-open li { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .race-lobby-open h2 { font-size: 1rem; margin: 0 0 0.4rem; }
  .race-lobby-countdown { margin: 0; font-variant-numeric: tabular-nums; }
  .race-lobby-link { background: none; border: none; color: var(--color-primary, #60a5fa); text-decoration: underline; cursor: pointer; padding: 0; }
</style>
