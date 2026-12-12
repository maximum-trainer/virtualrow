/**
 * The folder under `public/assets/scenery/` a scenery model is served from,
 * by its id: the kit tiers by their letter, and a model the monthly llm-cad
 * run generated (`r-<course>-<name>`, #449 FR5) under its course id.
 */
const GENERATED = /^r-(\d+)-/;

export const sceneryFolderFor = (id: string): string => {
  const generated = GENERATED.exec(id);
  if (generated) return `tier-r/${generated[1]}`;
  // #890 FR3 — the generic OSM-building kit lives under `tier-d-osm/`.
  if (id.startsWith('d-osm-')) return 'tier-d-osm';
  // #957 FR1 — the mountain kit (`m-01`…`m-09`) lives under `tier-m/`. Matched
  // by its whole id shape, so another id starting with `m` still falls back.
  if (/^m-\d+$/.test(id)) return 'tier-m';
  const prefix = id[0]?.toLowerCase() ?? 'a';
  return `tier-${'abcdefglw'.includes(prefix) ? prefix : 'a'}`;
};
