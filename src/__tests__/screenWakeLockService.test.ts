import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ScreenWakeLockService,
  type VisibilityDocument,
  type WakeLockNavigator,
} from '../lib/adapters/screenWakeLockService';

/**
 * #1150 — the screen wake lock lives only for a rowing session.
 */

interface FakeNavigatorState {
  nav: WakeLockNavigator;
  requests: number;
  sentinels: Array<{ released: boolean; release: ReturnType<typeof vi.fn> }>;
  nextReject: Error | undefined;
}

function makeFakeNavigator(): FakeNavigatorState {
  const state: FakeNavigatorState = {
    requests: 0,
    sentinels: [],
    nextReject: undefined,
    nav: null as unknown as WakeLockNavigator,
  };
  state.nav = {
    wakeLock: {
      request: async () => {
        state.requests += 1;
        if (state.nextReject) {
          const err = state.nextReject;
          state.nextReject = undefined;
          throw err;
        }
        const sentinel = {
          released: false,
          release: vi.fn(async () => {
            sentinel.released = true;
          }),
        };
        state.sentinels.push(sentinel);
        return sentinel;
      },
    },
  };
  return state;
}

function makeFakeDocument(visibility: DocumentVisibilityState = 'visible'): {
  doc: VisibilityDocument;
  setVisibility: (state: DocumentVisibilityState) => void;
} {
  const listeners: Array<() => void> = [];
  let state = visibility;
  return {
    doc: {
      get visibilityState() {
        return state;
      },
      addEventListener: (_type, handler) => {
        listeners.push(handler);
      },
      removeEventListener: (_type, handler) => {
        const i = listeners.indexOf(handler);
        if (i >= 0) listeners.splice(i, 1);
      },
    },
    setVisibility: (next) => {
      state = next;
      for (const handler of [...listeners]) handler();
    },
  };
}

describe('ScreenWakeLockService (#1150)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('acquires one lock while a session runs and releases it on end', async () => {
    const { nav, sentinels } = makeFakeNavigator();
    const { doc } = makeFakeDocument();
    const svc = new ScreenWakeLockService({ navigator: nav, document: doc });

    await svc.acquire();
    expect(svc.isHeld()).toBe(true);
    expect(sentinels[0]?.released).toBe(false);

    await svc.release();
    expect(svc.isHeld()).toBe(false);
    expect(sentinels[0]?.released).toBe(true);
  });

  it('is idempotent across repeated acquires', async () => {
    const state = makeFakeNavigator();
    const { doc } = makeFakeDocument();
    const svc = new ScreenWakeLockService({ navigator: state.nav, document: doc });

    await svc.acquire();
    await svc.acquire();
    await svc.acquire();

    expect(state.requests).toBe(1);
    expect(svc.isHeld()).toBe(true);
  });

  it('no-ops when the API is not available (older browser)', async () => {
    const { doc } = makeFakeDocument();
    const nav: WakeLockNavigator = {};
    const svc = new ScreenWakeLockService({ navigator: nav, document: doc });

    await svc.acquire();
    expect(svc.isHeld()).toBe(false);
    await expect(svc.release()).resolves.toBeUndefined();
  });

  it('logs a rejection once and does not crash even if every retry fails', async () => {
    const { doc } = makeFakeDocument();
    const errors: Array<[string, unknown]> = [];
    const nav: WakeLockNavigator = {
      wakeLock: {
        request: () =>
          Promise.reject(new DOMException('denied', 'NotAllowedError')),
      },
    };
    const svc = new ScreenWakeLockService({
      navigator: nav,
      document: doc,
      onError: (m, e) => errors.push([m, e]),
    });

    await svc.acquire();
    await svc.acquire();
    await svc.acquire();

    expect(errors).toHaveLength(1);
    expect(errors[0]?.[0]).toContain('wake lock');
    expect(svc.isHeld()).toBe(false);
  });

  it('re-acquires when the tab returns to the foreground mid-session', async () => {
    const state = makeFakeNavigator();
    const { doc, setVisibility } = makeFakeDocument();
    const svc = new ScreenWakeLockService({ navigator: state.nav, document: doc });

    await svc.acquire();
    expect(state.requests).toBe(1);

    // Tab hides — browser releases the OS lock on its own, we represent that.
    state.sentinels[0]!.released = true;
    setVisibility('hidden');
    expect(svc.isHeld()).toBe(false);

    // Tab returns — the service re-acquires.
    setVisibility('visible');
    // Visibility handler fires acquire asynchronously; flush.
    await Promise.resolve();
    await Promise.resolve();
    expect(state.requests).toBe(2);
    expect(svc.isHeld()).toBe(true);
  });

  it('does not re-acquire after an explicit release', async () => {
    const state = makeFakeNavigator();
    const { doc, setVisibility } = makeFakeDocument();
    const svc = new ScreenWakeLockService({ navigator: state.nav, document: doc });

    await svc.acquire();
    await svc.release();

    // Any later visibility toggles must not resurrect the lock.
    setVisibility('hidden');
    setVisibility('visible');
    await Promise.resolve();

    expect(state.requests).toBe(1);
    expect(svc.isHeld()).toBe(false);
  });

  it('defers acquisition while the tab starts hidden, then acquires on reveal', async () => {
    const state = makeFakeNavigator();
    const { doc, setVisibility } = makeFakeDocument('hidden');
    const svc = new ScreenWakeLockService({ navigator: state.nav, document: doc });

    await svc.acquire();
    expect(state.requests).toBe(0);
    expect(svc.isHeld()).toBe(false);

    setVisibility('visible');
    await Promise.resolve();
    await Promise.resolve();
    expect(state.requests).toBe(1);
    expect(svc.isHeld()).toBe(true);
  });
});
