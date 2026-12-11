// Laptop GPU check, 11 Dec (#1191 follow-up): the slot-0 ghost drew as a
// bare hull. Slots 1..N wrote their pose into slot 0's scratch inside the
// per-primitive loop, so from the second primitive on slot 0's crew and
// oars were placed at the last extra ghost's pose. The draw loop lives in
// the GPU-only frame closure, so this pins the scratch wiring at source.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const source = readFileSync(path.join(__dirname, '..', 'rideScene.ts'), 'utf8');

const scratchOf = (name: string): string | undefined =>
  new RegExp(`const ${name} = scullPoseScratch\\.(\\w+);`).exec(source)?.[1];

describe('ghost pose scratch (slot 0 vs slots 1..N)', () => {
  it('extra ghosts write a pose scratch of their own, not slot 0’s', () => {
    const slot0 = scratchOf('ghostPoseArgs');
    const extras = scratchOf('extraGhostPoseArgs');
    expect(slot0).toBe('ghost');
    expect(extras).toBeDefined();
    expect(extras).not.toBe(slot0);
  });

  it('every pose scratch the draw loop reads is declared', () => {
    for (const name of ['ghostPoseArgs', 'extraGhostPoseArgs']) {
      const key = scratchOf(name);
      expect(source).toMatch(new RegExp(`\\n\\s+${key}: \\{ boatTrs: mat4\\(\\)`));
    }
  });
});
