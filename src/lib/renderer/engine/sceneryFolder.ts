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
  const prefix = id[0]?.toLowerCase() ?? 'a';
  return `tier-${'abcdefgl'.includes(prefix) ? prefix : 'a'}`;
};
