// #892 Phase 1 — exemplar property-based test.
//
// `parseKMLCoordinateList` (and every other track parser) must produce a
// `ParsedCoordinateList` whose counters obey the laws declared in
// src/lib/domain/parsedCoordinateList.ts. Example tests pick inputs; these
// tests let fast-check pick inputs instead, within a bounded shape, and
// report a minimal shrunken counter-example on a failure.
//
// The seed is fixed so a regression is reproducible from the PR.

import fc from 'fast-check'
import { describe, it } from 'vitest'
import { parseKMLCoordinateList } from '../../lib/utils/coordinateUtils'
import {
  countersNonNegative,
  totalsLawHolds,
  totalsMonotonic,
} from '../../lib/domain/parsedCoordinateList'

// Deterministic across runs so a counter-example in CI logs is the same one
// you get locally.
const SEED = 0x89200001
const NUM_RUNS = 200

// Arbitrary KML tuple: a quarter of the time intentionally malformed so the
// parser sees a mix of well-formed and dropped inputs. KML order is lng,lat.
const kmlTuple = fc.oneof(
  { arbitrary: fc.tuple(fc.double({ min: -180, max: 180, noNaN: true }), fc.double({ min: -90, max: 90, noNaN: true })).map(([lng, lat]) => `${lng},${lat}`), weight: 3 },
  { arbitrary: fc.string({ minLength: 0, maxLength: 12 }).filter((s) => !s.includes(' ')), weight: 1 },
)

// The text a parser reads: whitespace-separated tuples.
const kmlListText = fc.array(kmlTuple, { minLength: 0, maxLength: 64 }).map((tuples) => tuples.join(' '))

describe('ParsedCoordinateList laws (#892 Phase 1)', () => {
  it('parseKMLCoordinateList obeys the totals law for every input', () => {
    fc.assert(
      fc.property(kmlListText, (text) => totalsLawHolds(parseKMLCoordinateList(text))),
      { seed: SEED, numRuns: NUM_RUNS },
    )
  })

  it('parseKMLCoordinateList counters are non-negative', () => {
    fc.assert(
      fc.property(kmlListText, (text) => countersNonNegative(parseKMLCoordinateList(text))),
      { seed: SEED, numRuns: NUM_RUNS },
    )
  })

  it('parseKMLCoordinateList totals grow monotonically with input length', () => {
    // Property: appending more tuples to the end can only raise `total`,
    // `coordinates.length` and `dropped`. The parser is whitespace-split, so
    // a prefix at a tuple boundary is a well-defined prefix of the input.
    const tuplesArb = fc.array(kmlTuple, { minLength: 0, maxLength: 64 })
    fc.assert(
      fc.property(tuplesArb, fc.nat(64), (tuples, cut) => {
        const prefixTuples = tuples.slice(0, Math.min(cut, tuples.length))
        const prefix = parseKMLCoordinateList(prefixTuples.join(' '))
        const whole = parseKMLCoordinateList(tuples.join(' '))
        return totalsMonotonic(prefix, whole)
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    )
  })
})
