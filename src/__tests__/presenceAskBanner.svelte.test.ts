import { render, fireEvent, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach } from 'vitest';
import PresenceAskBanner from '../lib/ui/PresenceAskBanner.svelte';
import { PresenceOptInStore } from '../lib/adapters/presenceOptInStore';

// #1523 (UX-15) FR5 — ask once, on a signed-in row, when never chosen.
describe('PresenceAskBanner', () => {
  beforeEach(() => localStorage.clear());

  it('asks on a signed-in row when the setting was never chosen; Yes turns it on', async () => {
    const store = new PresenceOptInStore();
    render(PresenceAskBanner, { store, rowingSignedIn: true });
    expect(screen.getByTestId('presence-ask-banner').textContent).toContain('Show me to other rowers on my route?');
    await fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(store.isEnabled()).toBe(true);
    expect(screen.queryByTestId('presence-ask-banner')).toBeNull();
  });

  it('Not now records off, and the question is not asked again', async () => {
    const store = new PresenceOptInStore();
    const first = render(PresenceAskBanner, { store, rowingSignedIn: true });
    await fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(store.isEnabled()).toBe(false);
    expect(store.hasChosen()).toBe(true);
    first.unmount();
    render(PresenceAskBanner, { store, rowingSignedIn: true });
    expect(screen.queryByTestId('presence-ask-banner')).toBeNull();
  });

  it('a guest, or a rower not on a row, is not asked', () => {
    const store = new PresenceOptInStore();
    render(PresenceAskBanner, { store, rowingSignedIn: false });
    expect(screen.queryByTestId('presence-ask-banner')).toBeNull();
  });
});
