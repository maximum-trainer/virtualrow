// #1143 (RV-24) — the live race state machine lives in the pure domain
// (src/lib/domain/raceSession.ts) since #1414 (RR-17), so the browser's local
// race simulator runs the very same rules as the RaceRoom Durable Object.
export * from '../../../../src/lib/domain/raceSession';
