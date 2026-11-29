# `src/lib/domain/` — the pure layer

Introduced by #892 Phase 1.

Everything in this directory is:

- Pure TypeScript. No Effect, no `async`, no `await`, no I/O.
- Total and referentially transparent. The same inputs produce the same
  outputs, every time.
- Expressed as discriminated unions and branded types; no bare primitives
  where a wrapper would carry intent.
- Strict-mode ready from day one: `tsc -p tsconfig.strict.json` passes
  without this file appearing in `ratchet/strict-typing.json`.
- Covered by property-based tests (`fast-check`) under
  `src/__tests__/domain/`, asserting algebraic laws rather than hand-picked
  examples.

Effectful code — I/O, BLE, HTTP, FIT upload, persistence — belongs in
`src/lib/adapters/` (named `src/lib/services/` before #892 Phase 2) and talks
to the domain through port types in `src/lib/ports/`. See `agents.md` §3
and §4.
