import type { BuildingFacts } from '../types/landscape';

export type { BuildingFacts };

type Tags = Readonly<Record<string, string>>;

/** The first of `keys` that says something. */
const said = (tags: Tags, ...keys: readonly string[]): string | undefined =>
  keys.map((key) => tags[key]?.trim()).find((value) => value && !/^(yes|no|vacant|unknown)$/i.test(value));

const levelsOf = (raw: string | undefined): number | undefined => {
  const n = Number.parseFloat(raw ?? '');
  return Number.isFinite(n) && n > 0 && n < 10 ? n : undefined;
};

const yearOf = (raw: string | undefined): number | undefined => {
  const year = /(?:^|\D)(1\d{3}|20\d{2})(?!\d)/.exec(raw ?? '')?.[1];
  return year === undefined ? undefined : Number(year);
};

export const buildingFacts = (tags: Tags | undefined): BuildingFacts => {
  if (!tags) return {};
  const roofShape = said(tags, 'roof:shape');
  const colour = said(tags, 'building:colour', 'colour');
  const material = said(tags, 'building:material', 'material');
  const roofColour = said(tags, 'roof:colour');
  const roofMaterial = said(tags, 'roof:material');
  const roofLevels = levelsOf(tags['roof:levels']);
  const year = yearOf(tags['start_date'] ?? tags['construction_date']);
  const use = said(tags, 'shop', 'amenity', 'tourism', 'office', 'building:use');
  const name = said(tags, 'name');
  const listed = tags['heritage'] !== undefined && tags['heritage'] !== 'no';
  return {
    ...(roofShape ? { roofShape } : {}),
    ...(colour ? { colour } : {}),
    ...(material ? { material } : {}),
    ...(roofColour ? { roofColour } : {}),
    ...(roofMaterial ? { roofMaterial } : {}),
    ...(roofLevels ? { roofLevels } : {}),
    ...(year ? { year } : {}),
    ...(listed ? { heritage: true } : {}),
    ...(use ? { use } : {}),
    ...(name ? { name } : {}),
  };
};
