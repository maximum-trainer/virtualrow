/** The kind of water a route rows on (#493). Moved here from `adapters/routeEnrichmentService` (#1764 FR1.2), which re-exports it. */
export type WaterBodyType =
  | 'river'
  | 'canal'
  | 'stream'
  | 'lake'
  | 'reservoir'
  /** Sea, bays, straits, and lakes too wide to see across (#493 D12 c, D13). */
  | 'open_water'
  | 'unknown';
