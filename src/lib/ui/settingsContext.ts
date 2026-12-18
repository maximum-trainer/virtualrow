/**
 * #1523 (UX-15) FR7 — lets a page open the gear panel (the layout owns it).
 * Preferences uses it for its "Row screen settings" button.
 */
import { getContext, setContext } from 'svelte';

const KEY = Symbol('virtualrow:open-settings');

export const provideOpenSettings = (open: () => void): void => {
  setContext(KEY, open);
};

/** `undefined` outside the layout (a test or a smoke page). */
export const getOpenSettings = (): (() => void) | undefined => getContext<(() => void) | undefined>(KEY);
