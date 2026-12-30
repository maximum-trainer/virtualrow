/**
 * The rower's clothing/hair/hat choices, remembered (issue #474) — Svelte-runes
 * port of the pre-#542 `useRowerAppearance` hook.
 *
 * Backed by the framework-free `rowerAppearanceService`, so the stored shape is
 * the same one the (future) scene reads. The scene-side `resolveAppearanceColors`
 * is deliberately NOT pulled in here — it is pre-#542 renderer code that lands with the
 * workout/scene slice.
 */
import { createDefaultRowerAppearanceService } from '../adapters/profileSync';
import {
  DEFAULT_ROWER_APPEARANCE,
  type RowerAppearancePreference,
  type RowerAppearanceService,
} from '../adapters/rowerAppearanceService';
import { testSeamsEnabled } from '../deployEnv';

/**
 * #650 FR10 / AC10 — under Playwright, `__VIRTUALROW_APPEARANCE` reads back
 * the merged preference the picker last applied.
 */
const publishForTests = (appearance: RowerAppearancePreference): void => {
  const w = globalThis as { __PLAYWRIGHT_TESTING?: boolean; __VIRTUALROW_APPEARANCE?: RowerAppearancePreference };
  if (testSeamsEnabled(w)) w.__VIRTUALROW_APPEARANCE = { ...appearance };
};

export class RowerAppearanceStore {
  readonly #service: RowerAppearanceService;

  appearance = $state<RowerAppearancePreference>({ ...DEFAULT_ROWER_APPEARANCE });

  constructor(service: RowerAppearanceService = createDefaultRowerAppearanceService()) {
    this.#service = service;
    this.appearance = service.read();
    publishForTests(this.appearance);
    void this.sync();
  }

  /**
   * Pull the signed-in athlete's server copy (#477) and show it when it is
   * newer. A no-op for guests, offline, or when no API is configured.
   */
  async sync(): Promise<void> {
    const next = await this.#service.sync?.();
    if (next) {
      this.appearance = next;
      publishForTests(next);
    }
  }

  setSlot<K extends keyof RowerAppearancePreference>(
    slot: K,
    value: RowerAppearancePreference[K],
  ): void {
    const next = { ...this.appearance, [slot]: value };
    this.#service.write(next);
    this.appearance = next;
    publishForTests(next);
  }

  /** Set several slots at once: a matching kit is one choice, and one write. */
  apply(patch: Partial<RowerAppearancePreference>): void {
    const next = { ...this.appearance, ...patch };
    this.#service.write(next);
    this.appearance = next;
    publishForTests(next);
  }

  reset(): void {
    this.#service.write(DEFAULT_ROWER_APPEARANCE);
    this.appearance = { ...DEFAULT_ROWER_APPEARANCE };
    publishForTests(this.appearance);
  }
}
