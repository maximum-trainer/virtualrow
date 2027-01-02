import type { LandCoverKind } from '../types/landscape';

/** The kinds a park answer adds: open green land with scattered trees. */
export const PARKLAND_KINDS: ReadonlySet<LandCoverKind> = new Set<LandCoverKind>(['park', 'cemetery']);
