#!/usr/bin/env node
// Opponents for a regatta on the local Worker (`npm run race:local`).
//
// Each bot is a crew signed in as its own athlete through a local test
// sign-in (virtualrow-api src/auth.ts `localTestAthlete`, on only under
// LOCAL_TEST_AUTH=1 and on localhost). A bot joins through the races API,
// opens the race-room socket, reports ready and, from "Go", sends monitor
// readings once a second, the way a real crew's app does.
//
//   node scripts/race-bots.mjs --race <id> [--bots 5] [--api http://127.0.0.1:8787]
//
// The regatta spec (playwright/tests/visual/rr-regatta-routes.spec.ts) imports
// startBot from here.
import { pathToFileURL } from 'node:url';

/** The five opponents, fastest first. Speed in metres per second. */
export const BOTS = [
  { id: 'bot1', name: 'Ada', mps: 4.55 },
  { id: 'bot2', name: 'Bea', mps: 4.45 },
  { id: 'bot3', name: 'Cal', mps: 4.35 },
  { id: 'bot4', name: 'Dee', mps: 4.25 },
  { id: 'bot5', name: 'Eli', mps: 4.15 },
];

export const DEFAULT_API = 'http://127.0.0.1:8787';

/** The bearer a local Worker accepts as athlete `id` called `name`. */
export function localTestToken(id, name) {
  return `local-test.${id}.${encodeURIComponent(name)}`;
}

/**
 * One reading `t` seconds after "Go". Speed wobbles a little stroke to stroke,
 * but the distance never goes backwards (the room rejects that), and stops
 * 20 m past the line.
 */
export function botReading(bot, t, rowedSoFar, distanceM) {
  const jitter = 1 + 0.03 * Math.sin(t / 3 + bot.mps);
  const metres = Math.max(rowedSoFar, Math.min(distanceM + 20, bot.mps * Math.max(0, t) * jitter));
  const spm = 30 + Math.round((bot.mps - 4) * 10);
  return {
    kind: 'reading',
    metres,
    paceSPer500: 500 / bot.mps,
    spm,
    strokePhase: ((Math.max(0, t) * spm) / 60) % 1,
    driveRatio: 0.4,
  };
}

/**
 * Whether a bot should say "ready" again on this room state: the room has not
 * marked it ready and the start has not begun. As row/+page.svelte does.
 */
export function needsReadyAgain(state, name) {
  const crews = Array.isArray(state.crews) ? state.crews : [];
  const me = crews.find((c) => c && c.name === name);
  return Boolean(me) && me.ready !== true && typeof state.goAtMs !== 'number' && typeof state.attentionAtMs !== 'number';
}

/** Joins `raceId` as `bot` and rows it. Resolves once joined; `stop()` ends it. */
export async function startBot(raceId, bot, distanceM, { api = DEFAULT_API } = {}) {
  const tok = localTestToken(bot.id, bot.name);
  const log = [];
  const res = await fetch(`${api}/api/races/${encodeURIComponent(raceId)}/entries`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: bot.name }),
  });
  log.push(`join ${res.status} ${(await res.text()).slice(0, 120)}`);
  if (!res.ok) throw new Error(`${bot.name} could not join: ${log.join(' | ')}`);

  const ws = new WebSocket(`${api.replace(/^http/, 'ws')}/api/races/${encodeURIComponent(raceId)}/ws`, [`bearer.${tok}`]);
  let goAtMs = null;
  let done = false;
  let rowed = 0;
  ws.addEventListener('open', () => {
    log.push('open');
    ws.send(JSON.stringify({ kind: 'ready' }));
  });
  ws.addEventListener('close', (e) => log.push(`close ${e.code}`));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.kind === 'state') {
      goAtMs = typeof m.goAtMs === 'number' ? m.goAtMs : null;
      if (needsReadyAgain(m, bot.name)) {
        log.push('ready again');
        ws.send(JSON.stringify({ kind: 'ready' }));
      }
      if (m.finished === true || m.abandoned === true) done = true;
    } else if (m.kind !== 'pong') log.push(JSON.stringify(m).slice(0, 140));
  });
  const timer = setInterval(() => {
    if (ws.readyState !== 1 || goAtMs === null || done) return;
    const t = (Date.now() - goAtMs) / 1000;
    if (t < 0) return;
    const reading = botReading(bot, t, rowed, distanceM);
    rowed = reading.metres;
    ws.send(JSON.stringify(reading));
  }, 1000);
  return {
    name: bot.name,
    log,
    stop: () => {
      clearInterval(timer);
      try {
        ws.close(1000, 'done');
      } catch {
        /* already closed */
      }
    },
  };
}

export function parseBotArgs(argv) {
  const opts = { race: null, bots: BOTS.length, api: DEFAULT_API };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--race') opts.race = argv[++i] ?? null;
    else if (a === '--bots') opts.bots = Math.max(1, Math.min(BOTS.length, Number(argv[++i]) || BOTS.length));
    else if (a === '--api') opts.api = argv[++i] ?? DEFAULT_API;
  }
  return opts;
}

async function main() {
  const opts = parseBotArgs(process.argv.slice(2));
  if (!opts.race) {
    console.error('usage: node scripts/race-bots.mjs --race <id> [--bots 5] [--api http://127.0.0.1:8787]');
    process.exit(2);
  }
  const host = localTestToken('host1', 'Sam Host');
  const race = await (await fetch(`${opts.api}/api/races/${encodeURIComponent(opts.race)}`, { headers: { Authorization: `Bearer ${host}` } })).json();
  const distanceM = typeof race.distanceM === 'number' ? race.distanceM : 2000;
  const running = [];
  for (const bot of BOTS.slice(0, opts.bots)) {
    running.push(await startBot(opts.race, bot, distanceM, { api: opts.api }));
    console.log(`${bot.name} joined race ${opts.race}`);
  }
  console.log('Rowing. Ctrl+C to stop.');
  process.on('SIGINT', () => {
    for (const b of running) {
      b.stop();
      console.log(`${b.name}: ${b.log.join(' | ')}`);
    }
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
