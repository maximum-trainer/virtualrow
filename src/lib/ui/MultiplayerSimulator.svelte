<!--
  MultiplayerSimulator — Debug-panel control for multiplayer without a second
  person. Free rows (#1424, RR-26 FR3): bots join the route's room as sockets
  of the browser's local room and publish through the same path a second
  rower's boat takes, so the publisher, port, socket and room rules are all
  exercised. The engine's canned-roster seam stays for marketing shots only
  (FR7). Races: "Simulate a race" plays the server's race rules locally
  (#1414). DOM, class names and copy follow PM5Simulator so
  `PM5Simulator.css` keeps styling it.
-->
<script lang="ts">
  import './PM5Simulator.css';
  import type { SimulatedRaceSettings } from '../adapters/localRaceRoom';
  import type { LocalRouteRoom } from '../adapters/localRouteRoom';
  import { defaultBots, type BotDirection, type BotScript } from '../domain/presenceBots';
  import { LOCAL_PRESENCE_KEY, localPresenceRoomOn, sharedLocalRouteRoom } from './sharedPresence';
  import { presenceBotRun } from './presenceBotRun.svelte';

  interface Props {
    /** The tab's local room, or null while the Debug switch is off. Overridable for tests. */
    room?: LocalRouteRoom | null;
    /** Where the switch is kept; reloads apply it (ports are chosen at load). */
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
    reload?: () => void;
    /** #1414 (RR-17) — play a race on the local simulator (no server or sign-in). */
    onSimulateRace?: ((settings: SimulatedRaceSettings) => void) | undefined;
    onEndRace?: (() => void) | undefined;
    /** A simulated race is in hand. */
    raceSimulated?: boolean;
  }

  let {
    room = localPresenceRoomOn() ? sharedLocalRouteRoom() : null,
    storage = typeof localStorage === 'undefined' ? null : localStorage,
    reload = () => location.reload(),
    onSimulateRace,
    onEndRace,
    raceSimulated = false,
  }: Props = $props();

  // #1414 FR2 — "Simulate a race".
  let raceKind = $state<'regatta' | 'head'>('regatta');
  let raceDistanceM = $state(500);
  let raceCrews = $state(6);
  let racePaceMps = $state(4.5);
  let raceSpm = $state(30);
  let raceVariability = $state(5);
  let raceFalseStart = $state(false);
  let raceStop = $state(false);
  let raceStopAtM = $state(250);
  let raceDisconnect = $state(false);
  let raceDisconnectForS = $state(10);
  let raceSprint = $state(true);

  function simulateRace() {
    onSimulateRace?.({
      kind: raceKind,
      distanceM: raceDistanceM,
      crews: raceCrews,
      paceMps: racePaceMps,
      spm: raceSpm,
      variability: raceVariability / 100,
      falseStart: raceFalseStart,
      stopAtM: raceStop ? raceStopAtM : null,
      disconnectForS: raceDisconnect ? raceDisconnectForS : null,
      sprintFinish: raceSprint,
    });
  }

  let isExpanded = $state(false);
  // #1424 FR3 — bots through the local room.
  let count = $state(3);
  let distanceSpreadM = $state(20);
  let speedMps = $state(4.2);
  let strokeRate = $state(30);
  let direction = $state<BotDirection>('up');
  let turnAtEnd = $state(false);
  let stopOn = $state(false);
  let stopAtM = $state(300);
  let silentOn = $state(false);
  let silentForS = $state(10);
  let leaveOn = $state(false);
  let leaveAtS = $state(30);
  // The run lives outside this control: closing the Debug panel unmounts it.
  const running = $derived(presenceBotRun.current);
  let notice = $state('');

  function setLocalRoom(on: boolean) {
    if (on) storage?.setItem(LOCAL_PRESENCE_KEY, '1');
    else storage?.removeItem(LOCAL_PRESENCE_KEY);
    reload();
  }

  /** The bots' scripts: Bot 1 stops, Bot 2 goes silent at 10 s, Bot 3 leaves. */
  function scriptBots(baseM: number): BotScript[] {
    return defaultBots(count, baseM, speedMps, strokeRate, distanceSpreadM).map((b, i) => ({
      ...b,
      direction,
      turnAtEnd,
      ...(stopOn && i === 0 ? { stopAtM } : {}),
      ...(silentOn && i === 1 ? { silentAtS: 10, silentForS } : {}),
      ...(leaveOn && i === 2 ? { leaveAtS } : {}),
    }));
  }

  /** How long the bots wait for the rower's first position, and how often they look. */
  const WAIT_FOR_ROWER_MS = 5_000;
  const WAIT_STEP_MS = 250;
  let waiting: ReturnType<typeof setTimeout> | null = null;

  function startBots() {
    if (!room) return;
    const routeId = room.rowerRoutes()[0];
    if (routeId === undefined) {
      notice = 'Start a row (with "Show me to other rowers" on) first: the bots join your route.';
      return;
    }
    if (waiting !== null) clearTimeout(waiting);
    // The bots start where the rower is, so they wait for its first position
    // (a socket that has not published yet reads as no position, not 0 m).
    const place = (waitedMs: number): void => {
      waiting = null;
      if (!room) return;
      const at = room.rowerPosition(routeId);
      if (at === undefined) {
        if (waitedMs >= WAIT_FOR_ROWER_MS) {
          notice = 'No position from your row yet: row a few strokes, then add the bots again.';
          return;
        }
        notice = 'Waiting for your position…';
        waiting = setTimeout(() => place(waitedMs + WAIT_STEP_MS), WAIT_STEP_MS);
        return;
      }
      const bots = scriptBots(at);
      presenceBotRun.start({ stop: room.startBots(routeId, bots), bots: bots.length });
      notice = '';
    };
    place(0);
  }

  function stopBots() {
    presenceBotRun.stop();
  }
</script>

<div class="pm5-simulator-container multiplayer-simulator-container">
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="simulator-header" onclick={() => (isExpanded = !isExpanded)}>
    <div class="simulator-title">
      <span class="simulator-icon">👥</span>
      <span>Multiplayer Simulator</span>
      {#if running}<span class="status-badge active">{running.bots} LIVE</span>{/if}
    </div>
    <button class="expand-btn">
      {isExpanded ? '▼' : '▶'}
    </button>
  </div>

  {#if isExpanded}
    <div class="simulator-content">
      <section class="presence-simulator" data-testid="presence-simulator">
        <h4>Free-row bots</h4>
        <label class="setting-item">
          <input
            type="checkbox"
            checked={room !== null}
            onchange={(e) => setLocalRoom(e.currentTarget.checked)}
            data-testid="presence-sim-local-room"
          />
          Local room (tabs of this browser share a route; reloads)
        </label>
        {#if room}
          <div class="settings-grid">
            <label class="setting-item">Bots
              <input type="number" min="1" max="19" bind:value={count} data-testid="presence-sim-count" />
            </label>
            <label class="setting-item">Spread (± m)
              <input type="number" min="0" max="500" bind:value={distanceSpreadM} data-testid="presence-sim-spread" />
            </label>
            <label class="setting-item">Speed (m/s)
              <input type="number" min="0" max="8" step="0.1" bind:value={speedMps} data-testid="presence-sim-speed" />
            </label>
            <label class="setting-item">Rate (spm)
              <input type="number" min="0" max="44" bind:value={strokeRate} data-testid="presence-sim-rate" />
            </label>
            <label class="setting-item">Direction
              <select bind:value={direction} data-testid="presence-sim-direction">
                <option value="up">Up the route</option>
                <option value="down">Down the route</option>
              </select>
            </label>
          </div>
          <fieldset class="race-simulator-events">
            <legend>Scripted events</legend>
            <label><input type="checkbox" bind:checked={turnAtEnd} data-testid="presence-sim-turn" /> Turn at the end</label>
            <label><input type="checkbox" bind:checked={stopOn} data-testid="presence-sim-stop" /> Bot 1 stops at
              <input type="number" min="0" step="50" bind:value={stopAtM} /> m</label>
            <label><input type="checkbox" bind:checked={silentOn} data-testid="presence-sim-silent" /> Bot 2 goes silent at 10 s for
              <input type="number" min="1" max="120" bind:value={silentForS} /> s</label>
            <label><input type="checkbox" bind:checked={leaveOn} data-testid="presence-sim-leave" /> Bot 3 leaves after
              <input type="number" min="1" max="600" bind:value={leaveAtS} /> s</label>
          </fieldset>
          <div class="simulator-actions">
            {#if running}
              <button type="button" class="btn btn-stop" onclick={stopBots} data-testid="presence-sim-stop-bots">⏹ Remove {running.bots} bots</button>
            {:else}
              <button type="button" class="btn btn-start" onclick={startBots} data-testid="presence-sim-start">▶ Add {count} bots</button>
            {/if}
          </div>
          {#if notice}<p class="simulator-hint" data-testid="presence-sim-notice">{notice}</p>{/if}
        {/if}
        <p class="simulator-hint">
          Bots row on your route through the same room a second rower uses. No server needed.
        </p>
      </section>

      {#if onSimulateRace}
        <form class="race-simulator" data-testid="race-simulator" onsubmit={(e) => (e.preventDefault(), simulateRace())}>
          <h4>Simulate a race</h4>
          <div class="settings-grid">
            <label class="setting-item">Format
              <select bind:value={raceKind} data-testid="race-sim-kind">
                <option value="regatta">Regatta (up to 6 lanes)</option>
                <option value="head">Head race (10 s apart)</option>
              </select>
            </label>
            <label class="setting-item">Distance (m)
              <input type="number" min="100" max="42195" step="100" bind:value={raceDistanceM} data-testid="race-sim-distance" />
            </label>
            <label class="setting-item">Crews, you included
              <input type="number" min="1" max="20" bind:value={raceCrews} data-testid="race-sim-crews" />
            </label>
            <label class="setting-item">Bot pace (m/s)
              <input type="number" min="1" max="7" step="0.1" bind:value={racePaceMps} data-testid="race-sim-pace" />
            </label>
            <label class="setting-item">Bot rate (spm)
              <input type="number" min="16" max="44" bind:value={raceSpm} data-testid="race-sim-rate" />
            </label>
            <label class="setting-item">Variability (%)
              <input type="number" min="0" max="50" bind:value={raceVariability} data-testid="race-sim-variability" />
            </label>
          </div>
          <fieldset class="race-simulator-events">
            <legend>Scripted events</legend>
            <label><input type="checkbox" bind:checked={raceFalseStart} data-testid="race-sim-false-start" /> Bot 1 false-starts</label>
            <label><input type="checkbox" bind:checked={raceStop} data-testid="race-sim-stop" /> Bot 2 stops at
              <input type="number" min="0" step="50" bind:value={raceStopAtM} /> m</label>
            <label><input type="checkbox" bind:checked={raceDisconnect} data-testid="race-sim-disconnect" /> Bot 3 disconnects for
              <input type="number" min="1" max="120" bind:value={raceDisconnectForS} /> s</label>
            <label><input type="checkbox" bind:checked={raceSprint} data-testid="race-sim-sprint" /> Sprint finish</label>
          </fieldset>
          <div class="simulator-actions">
            <button type="submit" class="btn btn-start" data-testid="race-sim-start">🏁 Simulate a race</button>
            {#if raceSimulated}
              <button type="button" class="btn btn-stop" onclick={() => onEndRace?.()} data-testid="race-sim-end">End simulated race</button>
            {/if}
          </div>
          <p class="simulator-hint">Runs the server's race rules in this tab with bot crews: no server or sign-in.</p>
        </form>
      {/if}
    </div>
  {/if}
</div>

<style>
  .presence-simulator h4 { margin: 0 0 0.4rem; font-size: 0.85rem; }
  .presence-simulator label { display: flex; gap: 0.3rem; align-items: center; font-size: 0.8rem; }
  .presence-simulator input[type='number'] { width: 4.5rem; }
  .race-simulator { margin-top: 0.75rem; border-top: 1px solid rgba(255, 255, 255, 0.15); padding-top: 0.5rem; }
  .race-simulator h4 { margin: 0 0 0.4rem; font-size: 0.85rem; }
  .race-simulator label { display: flex; gap: 0.3rem; align-items: center; font-size: 0.8rem; }
  .race-simulator input[type='number'] { width: 4.5rem; }
  .race-simulator-events { display: flex; flex-direction: column; gap: 0.2rem; border: none; padding: 0.3rem 0; margin: 0; }
</style>
