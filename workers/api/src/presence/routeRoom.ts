// #438 Phase 3 — the `RouteRoom` Durable Object skeleton.
//
// One DO per route id, hibernatable WebSocket fan-out. The real upgrade +
// auth + fan-out lands in Phase 3b; this file is the compile-time shape
// the wrangler binding expects, plus a deliberately-small roster read
// method the counts snapshot will use.
//
// Keeping the class empty-but-exported lets the DO binding land in
// wrangler without changing runtime behaviour: with no `/api/presence/*`
// route in the Worker there's no way to reach it, so prod traffic sees
// no change. Phase 3b adds the routes and the fan-out.

/// <reference types="@cloudflare/workers-types" />

export interface RouteRoomState {
  state: DurableObjectState;
}

/**
 * One room per route, bound as `ROUTE_ROOM` in wrangler.toml.
 *
 * Phase 3a: skeleton only — accepts no connections, always empty.
 * Phase 3b: hibernatable WS accept, roster fan-out, 15 s counts
 * snapshot via `env.DB`.
 */
export class RouteRoom {
  readonly #state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.#state = state;
  }

  /** Any request to a room that is not a WebSocket upgrade is refused. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    // Phase 3b: acceptWebSocket(server), state.getTags, roster, fan-out.
    return new Response('Not Implemented', { status: 501 });
  }

  /** Test seam: the current roster size, for a counts snapshot. */
  size(): number {
    return this.#state.getWebSockets().length;
  }
}
