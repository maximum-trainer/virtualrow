import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { courseClickFor } from '../lib/ui/guestCourses';

describe('courseClickFor (#1574)', () => {
  it('a signed-in athlete imports any course', () => {
    expect(courseClickFor({ signedIn: true, preBaked: false })).toBe('import');
    expect(courseClickFor({ signedIn: true, preBaked: true })).toBe('import');
  });

  it('a guest imports a pre-baked course bundle-only (D1-a)', () => {
    expect(courseClickFor({ signedIn: false, preBaked: true })).toBe('import-bundle-only');
  });

  it('a guest is asked to sign in for a course with no bundle', () => {
    expect(courseClickFor({ signedIn: false, preBaked: false })).toBe('sign-in');
  });

  it('a guest never gets a live import', () => {
    fc.assert(
      fc.property(fc.boolean(), (preBaked) => courseClickFor({ signedIn: false, preBaked }) !== 'import'),
    );
  });
});
