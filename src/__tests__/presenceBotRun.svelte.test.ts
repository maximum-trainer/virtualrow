import { describe, expect, it, vi } from 'vitest';
import { presenceBotRun } from '../lib/ui/presenceBotRun.svelte';

describe('presenceBotRun (bots outlive the Debug panel)', () => {
  it('a new run stops the old one, and stop clears it', () => {
    const a = vi.fn();
    const b = vi.fn();
    presenceBotRun.start({ stop: a, bots: 2 });
    presenceBotRun.start({ stop: b, bots: 3 });
    expect(a).toHaveBeenCalledOnce();
    expect(presenceBotRun.current?.bots).toBe(3);
    presenceBotRun.stop();
    expect(b).toHaveBeenCalledOnce();
    expect(presenceBotRun.current).toBeNull();
  });
});
