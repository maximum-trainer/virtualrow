// #1517 (UX-09) FR1 — the start request is taken once.
import { describe, expect, it } from 'vitest';
import { requestStartOnArrival, takeStartOnArrival } from '../lib/ui/startOnArrival';

describe('startOnArrival (#1517 UX-09)', () => {
  it('is false until asked, true once after, then false again', () => {
    expect(takeStartOnArrival()).toBe(false);
    requestStartOnArrival();
    expect(takeStartOnArrival()).toBe(true);
    expect(takeStartOnArrival()).toBe(false);
  });
});
