import { BRIDGE_SPANS } from './bridgeSpans.generated';

/**
 * A curated (tier-r) or hand-authored span is the real bridge; the generic
 * kit bridge that enrichment builds from the same OSM crossing
 * (`crossingStructures`) is that bridge again. On the Head of the Charles the
 * Weeks Footbridge stood twice, its own model and a concrete road span, 0-1 m
 * apart, each with its own embankments. A generic bridge this close to an
 * authored span is dropped: the authored model stands for it.
 */
export const SPAN_COVER_METRES = 80;

/** Whether an authored span stands within {@link SPAN_COVER_METRES} of (x, z). */
export const coveredBySpan = (
  spans: readonly { readonly position: readonly [number, number, number] }[],
  x: number,
  z: number,
): boolean => spans.some(({ position }) => Math.hypot(position[0] - x, position[2] - z) < SPAN_COVER_METRES);

/** A kit bridge enrichment builds from a crossing, not a model of a real one. */
export const isGenericSpan = (id: string): boolean => !id.startsWith('r-');

interface SpanLike { readonly position: readonly [number, number, number] }

/**
 * The authored spans: hand-authored furniture spans and the curated
 * tier-r bridge models among the route's GLB groups.
 */
export const authoredSpansOf = (
  furniture: readonly (SpanLike & { readonly kind: string })[],
  groups: readonly { readonly id: string; readonly instances: readonly SpanLike[] }[],
  isSpan: (id: string) => boolean = (id) => id in BRIDGE_SPANS,
): SpanLike[] => [
  ...furniture.filter((p) => p.kind === 'span'),
  ...groups.filter((g) => isSpan(g.id) && !isGenericSpan(g.id)).flatMap((g) => g.instances),
];
