---
name: small-functions
description: Write and refactor virtualrow code as small, composable, testable functions over the ports-and-adapters layout, and split a long function without changing its behaviour. Use when writing any new function, when a function passes 30 lines or the small-functions ratchet fails, when asked to simplify, clean up, refactor or make code readable, and when reviewing whether a change kept its functions small and pure.
license: MIT
metadata:
  version: "1.0.0"
---

# Small, composable, testable functions

The rule in one line: **a function names one step, and a long function is a short one that names its steps.** Rules live in pure functions that can be tested with plain inputs; adapters and classes keep only I/O, state and ordering. `agents.md` §3 states the rules; this skill is how to apply them and how to split what already breaks them.

## Limits, and the ratchet that holds them

- Aim for **under 30 lines**. **60 is the limit.**
- `scripts/function-length-ratchet.mjs` measures every function in `src/lib`, `src/routes` and `workers` (tests and vendor excluded). It runs in `npm run verify`, pre-push, and the unit suite (`scripts/__tests__/functionLengthRatchet.test.mjs`), so CI enforces it too.
- `ratchet/function-length.json` lists the functions already over 60, keyed `file::Scope/name`, at their current length. It may only shrink:
  - a new function over 60 fails: split it;
  - a listed one that grew fails: split it rather than add to it;
  - a listed one that shrank, fell under 60 or vanished fails until its entry is lowered or dropped: run `npm run ratchet:functions -- --write` (it never adds or raises an entry).
- **Never add an entry by hand.** If a function cannot be split, it is two things pretending to be one: find the seam.
- Renaming or moving a listed function changes its key. Split it in the same change so the new key is under 60, or the check fails as a new long function.

## Shapes to reach for

| Smell | Shape | Example in the repo |
|---|---|---|
| One function reads, validates and builds | A pipeline of named steps, each a function of its inputs | `parsePlan`: `readPlanLines → validateHeader → validateStructure → validateTargets → buildPlan` |
| Closures sharing a dozen locals | A small context object built once, top-level functions that take it | `detectRoute` + `DetectionContext`; `resolveLine` + `LineSearch` |
| A ladder of sources tried in order | One function per source returning a result or `null`, joined with `??` | `fromAttachedTrack ?? fromUpstreamPath ?? fromTracedPolygons` |
| `if (type === 'a') … else if (type === 'b') …` | A `Map` from key to a small mapper (a `Map`, so `'toString'` can't hit the prototype) | `FINISHED_FRAMES` in `pm5MessageMap.ts` |
| Twenty `copy(parsed, 'x', data.y)` lines | A field table walked by one loop; keep the order if output key order matters | `LIVE_MOTION_FIELDS`, FTMS Rower Data fields |
| Business rule inside a class or adapter | Pure function in `src/lib/domain/` with `fast-check` laws; the class calls it | `targetCompliance.ts` out of `WorkoutProgressController` |
| Async method mixing I/O with assembly | I/O in the method; assembly in a pure builder taking the answers | `enrichRoute` → `runEnrichment` → `buildEnrichment` |
| A helper that returns a value and mutates state | Two helpers: one answers, one acts | `segmentEnd` (answers) vs `advance` (acts) |

Ports and adapters (the vendored `hexagonal-architecture` skill has the general form): `src/lib/domain/` is total and pure (no `effect`, no `async`, no I/O); `src/lib/ports/` are `Pick<>` types; adapters return `Effect` at the boundary. A function you extract from an adapter that touches no I/O belongs in the domain if it states a rowing rule, or stays a module-level function in the adapter if it only shapes data for that adapter.

Do not over-split: three concrete uses before a shared abstraction, and a helper called once is fine only when its name says something the inline code did not.

## Splitting a long function without changing behaviour

The maintainer's rule: no behaviour change without a test proving it. So:

1. **Pin first, in its own commit.** Write `src/__tests__/<thing>Characterisation.test.ts` that drives the function over a corpus and snapshots the output. It must pass on the old code. Good corpora:
   - recorded fixtures already in `src/__tests__/fixtures/` (OSM courses, rownative courses, PM5 frames);
   - a seeded generator (`mulberry32`) producing a few hundred inputs that reach every branch: missing fields, NaN, 0, limits, malformed lines, retries, failures;
   - for stateful code, a scripted run on fake timers and a seeded `random`, recording every output and event.
2. **Make the snapshot honest and small.**
   - Round non-integers with `toPrecision(6)` before recording: CI runs Node 24, the cloud container Node 22, and `Math.sin` and friends differ in the last bits. Check with `npx -y -p node@24 node node_modules/vitest/vitest.mjs run <file>`.
   - Keep `undefined` and `NaN` visible with a JSON replacer; keep key order if callers could see it.
   - Digest big outputs (`sha256`, 16 hex chars), keep the first few cases in full so a failure can be read, and keep the snapshot under ~200 KB.
   - Check the corpus reaches the branches (grep the snapshot for each outcome), not just that it passes.
3. **Refactor in a second commit with the snapshot untouched.** Preserve evaluation order where it is observable: the order `random()` is drawn, the order callbacks fire, the order problems are pushed before a stable sort.
4. **Add unit tests for what you extracted** when it became a public function or a domain module (property tests for laws), and pin any path the corpus missed with an ordinary test, committed before the refactor.
5. **Run `npm run ratchet:functions -- --write`** to lower or drop the entry, then `npm run verify`.

## Checklist

- [ ] No function over 60 lines added; none listed grew; entries lowered after a split
- [ ] The top-level function reads as a list of named steps
- [ ] Rules are pure functions with plain-input tests; domain rules in `src/lib/domain/` with `fast-check` laws
- [ ] Adapters keep I/O and ordering only; no new `as` casts or `await` outside the allow-listed files
- [ ] A refactor sits on a characterisation commit that passed on the old code and is unchanged after
- [ ] Snapshots rounded for Node 22/24 and under ~200 KB

## Related skills

- `outside-in-tdd` — new behaviour is still driven acceptance-red → unit-red → green
- `hexagonal-architecture` — where an extracted function belongs
- `verify-and-ship` — the checks to run before pushing
