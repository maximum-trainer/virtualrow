/**
 * #1086 — session-level game telemetry. One best-effort beacon per rowing
 * session, posted on session end. Fire-and-forget: a failure never bubbles
 * into UI.
 *
 * The opaque `anonUserId` is a per-browser uuid in `localStorage`; it has no
 * link to the signed-in athlete's intervals.icu id. The client never sends
 * its IP; the Worker never stores one.
 */

import type { PerformanceMode } from '../domain/performanceTier';
import type { TelemetryDeviceKind } from '../domain/telemetryDeviceKind';
import { readApiBaseUrl } from './apiBaseUrl';
import { DEPLOY_ENV, type DeployEnv } from '../deployEnv';
import {
  gameTelemetryPreferenceStore,
  type GameTelemetryPreferenceStore,
} from './gameSessionTelemetryPreferenceStore';

export type DeviceKind = TelemetryDeviceKind;
export type Tier = PerformanceMode;
export type Outcome = 'completed' | 'abandoned' | 'disconnected';
/** #1612 — whether the rower was signed in when the row started. */
export type Account = 'guest' | 'signed-in';

export const ANON_USER_ID_KEY = 'virtualrow:anonUserId';

export interface GameSessionTelemetryInput {
  id: string;
  startedAt: number;
  endedAt: number;
  elapsedMs: number;
  routeId: string | null;
  routeName: string | null;
  selectedDurationS: number | null;
  playerCount: number;
  deviceKind: DeviceKind;
  deviceLabel: string | null;
  tier: Tier | null;
  outcome: Outcome;
  /**
   * #1187 FR7 — what the row cost to draw (`rowPerformance`): the render
   * scale the governor settled on, its steps, and the row's p50 / p95 frame
   * interval and p95 GPU time. Null when the engine drew nothing.
   */
  renderScale?: number | null;
  governorSteps?: number | null;
  frameP50Ms?: number | null;
  frameP95Ms?: number | null;
  gpuP95Ms?: number | null;
  /** #1612 — guest (not signed in) or signed-in row; the row's own `isGuest`. */
  account?: Account | null;
}

export interface GameSessionTelemetryPayload extends GameSessionTelemetryInput {
  schemaVersion: 1;
  deployEnv: DeployEnv;
  anonUserId: string | null;
}

/**
 * A fresh anonymous id from the platform's secure generator. Never
 * Math.random (CodeQL js/insecure-randomness): with no Web Crypto there is
 * no id, and the payload carries null.
 */
function newAnonUserId(): string | null {
  if (typeof crypto === 'undefined') return null;
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `anon-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return null;
}

function readAnonUserId(): string | null {
  try {
    const existing = localStorage.getItem(ANON_USER_ID_KEY);
    if (existing && existing.length > 0) return existing;
    const uuid = newAnonUserId();
    if (!uuid) return null;
    localStorage.setItem(ANON_USER_ID_KEY, uuid);
    return uuid;
  } catch {
    return null;
  }
}

export function buildGameSessionPayload(input: GameSessionTelemetryInput): GameSessionTelemetryPayload {
  return {
    schemaVersion: 1,
    ...input,
    deployEnv: DEPLOY_ENV,
    anonUserId: readAnonUserId(),
  };
}

export interface ShipDeps {
  prefs?: GameTelemetryPreferenceStore;
  apiBaseUrl?: string | null;
  // These three are only split out for tests; prod wiring comes from `globalThis`.
  sendBeacon?: (url: string, body: string) => boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Best-effort send. Returns `true` when a beacon or fetch was attempted.
 * Opt-out and a missing API base URL return `false` silently.
 */
/**
 * The body goes as `text/plain`, a CORS-safelisted type, so neither the
 * beacon nor the fetch needs a preflight. A beacon is credentialed: an
 * `application/json` one to the cross-origin Worker was preflighted, refused
 * (no `Access-Control-Allow-Credentials`) and dropped without a trace while
 * `sendBeacon` still returned true, so production's game_sessions never got a
 * row (26 Dec 2026). The Worker reads the body as text either way.
 */
const BODY_TYPE = 'text/plain;charset=UTF-8';

export function shipGameSession(input: GameSessionTelemetryInput, deps: ShipDeps = {}): boolean {
  const prefs = deps.prefs ?? gameTelemetryPreferenceStore;
  if (!prefs.isEnabled()) return false;

  const apiBaseUrl = deps.apiBaseUrl ?? readApiBaseUrl();
  if (!apiBaseUrl) return false;

  const payload = buildGameSessionPayload(input);
  const url = `${apiBaseUrl.replace(/\/$/, '')}/api/telemetry/session`;
  const body = JSON.stringify(payload);

  const sendBeacon = deps.sendBeacon ?? (typeof navigator !== 'undefined' && 'sendBeacon' in navigator
    ? (u: string, b: string) => navigator.sendBeacon(u, new Blob([b], { type: BODY_TYPE }))
    : null);
  if (sendBeacon) {
    try {
      if (sendBeacon(url, body)) return true;
    } catch {
      // fall through to fetch
    }
  }

  const fetchImpl = deps.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) return false;
  // keepalive lets the request survive page-unload when sendBeacon didn't exist.
  fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': BODY_TYPE },
    body,
    keepalive: true,
  }).catch(() => {
    /* fire-and-forget */
  });
  return true;
}
