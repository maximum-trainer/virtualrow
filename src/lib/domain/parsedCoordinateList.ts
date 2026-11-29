// #892 Phase 1 — pure-domain laws for ParsedCoordinateList.
//
// These are not parsers. They are the invariants every parser's output must
// satisfy, named so they can be asserted from property-based tests
// (src/__tests__/domain/parsedCoordinateList.property.test.ts) without
// reaching into the KML or GeoJSON code paths.
//
// Kept total and framework-free: no Effect, no async, no I/O. Strict-mode
// ready — this file is NOT on the ratchet in ratchet/strict-typing.json.

import type { ParsedCoordinateList } from '../utils/coordinateUtils'

/**
 * Totals law: every tuple seen either lands in `coordinates` or in `dropped`,
 * and never both. The sum is exactly `total`.
 *
 * A parser that drops a tuple silently (missing from both buckets) or that
 * double-counts one (in both buckets) fails this.
 */
export function totalsLawHolds(list: ParsedCoordinateList): boolean {
  return list.coordinates.length + list.dropped === list.total
}

/**
 * Non-negativity law: none of the three counters may go below zero. A naive
 * subtraction bug or a signed-overflow refactor shows up here first.
 */
export function countersNonNegative(list: ParsedCoordinateList): boolean {
  return list.dropped >= 0 && list.coordinates.length >= 0 && list.total >= 0
}

/**
 * Monotonicity law: if a parser is handed a prefix of another input, the
 * resulting totals cannot decrease. This is what rules out "one bad tuple
 * poisons the whole list" regressions.
 */
export function totalsMonotonic(prefix: ParsedCoordinateList, whole: ParsedCoordinateList): boolean {
  return (
    prefix.total <= whole.total &&
    prefix.coordinates.length <= whole.coordinates.length &&
    prefix.dropped <= whole.dropped
  )
}
