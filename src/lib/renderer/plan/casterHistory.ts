/**
 * #1187 FR3 — the static shadow cache's staleness counter. #1149 — each bump
 * keeps the world box it spans, so a cascade it cannot reach stays cached.
 * Moved out of `sceneryMesh.ts`: pure bookkeeping, no GPU.
 *
 * A box is `[minX, minY, minZ, maxX, maxY, maxZ]`; null means "anywhere".
 */

export type CasterBox = Float32Array | null;

export interface CasterHistory {
  /** Bumped by every static caster change. */
  readonly version: number;
  /**
   * Record a change to a mesh's casters over `box`. A mesh that casts no
   * shadow, or moves every frame, changes no cache. `added` names a mesh that
   * had no casters before this change.
   */
  note(mesh: { readonly castsShadow: boolean; readonly dynamic: boolean }, box: CasterBox, added?: string | null): void;
  /** Whether any change since `version` may touch what `touches` covers. */
  changedSince(version: number, touches: (box: CasterBox) => boolean): boolean;
  /**
   * The meshes newly given casters since `version` where `touches` reaches,
   * when that is all that changed there; null when something else changed
   * (or the history no longer reaches back that far).
   */
  addsSince(version: number, touches: (box: CasterBox) => boolean): string[] | null;
}

interface Change {
  readonly version: number;
  readonly box: CasterBox;
  readonly added: string | null;
}

export const CASTER_HISTORY = 64;

export const createCasterHistory = (capacity = CASTER_HISTORY): CasterHistory => {
  let version = 0;
  const changes: Change[] = [];
  /** False when the oldest kept change is later than the one after `since`. */
  const reaches = (since: number): boolean => {
    const oldest = changes[0];
    return !!oldest && oldest.version <= since + 1;
  };
  return {
    get version() {
      return version;
    },
    note(mesh, box, added = null) {
      if (!mesh.castsShadow || mesh.dynamic) return;
      version += 1;
      changes.push({ version, box, added });
      if (changes.length > capacity) changes.shift();
    },
    changedSince(since, touches) {
      if (since >= version) return false;
      if (!reaches(since)) return true;
      return changes.some((c) => c.version > since && (c.box === null || touches(c.box)));
    },
    addsSince(since, touches) {
      if (since >= version) return [];
      if (!reaches(since)) return null;
      const adds: string[] = [];
      for (const c of changes) {
        if (c.version <= since) continue;
        if (c.box !== null && !touches(c.box)) continue;
        if (c.added === null || c.box === null) return null;
        if (!adds.includes(c.added)) adds.push(c.added);
      }
      return adds;
    },
  };
};

/** The box around both; null stands for no box. */
export const unionBox = (a: CasterBox, b: CasterBox): CasterBox => {
  if (!a) return b;
  if (!b) return a;
  return new Float32Array([
    Math.min(a[0]!, b[0]!), Math.min(a[1]!, b[1]!), Math.min(a[2]!, b[2]!),
    Math.max(a[3]!, b[3]!), Math.max(a[4]!, b[4]!), Math.max(a[5]!, b[5]!),
  ]);
};
