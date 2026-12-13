import { describe, it, expect } from 'vitest';

import { redactCrashPayload } from '../lib/utils/crashRedactor';

// #1170 FR4 / #1131: the storage-save-failed telemetry kind goes through
// the allowlist so the triage pipeline sees how often the banner lights.
describe('crashRedactor storage.save.failed kind', () => {
  it('preserves `kind: storage.save.failed` through the allowlist', () => {
    const out = redactCrashPayload({ kind: 'storage.save.failed' });
    expect(out.kind).toBe('storage.save.failed');
  });

  it('keeps authFailure null for a storage.save.failed payload', () => {
    const out = redactCrashPayload({ kind: 'storage.save.failed' });
    expect(out.authFailure).toBeNull();
  });
});
