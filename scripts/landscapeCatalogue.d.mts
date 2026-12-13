// Types for scripts/landscapeCatalogue.mjs (#1327).
export interface CatalogueRow {
  readonly id?: unknown;
  readonly status?: string;
  readonly [key: string]: unknown;
}
export interface BakeReport {
  readonly courseId: string;
  readonly status: string;
  readonly reason?: string;
}
export function catalogueIds(rows: readonly CatalogueRow[]): string[];
export function catalogueChanges(
  beforeRows: readonly CatalogueRow[],
  afterRows: readonly CatalogueRow[],
): { rebake: string[]; removed: string[] };
export function missingBundles(
  catalogue: readonly string[],
  bundleIds: readonly string[],
  reports?: readonly BakeReport[],
): Record<string, string>;
export function prunableFiles(fileNames: readonly string[], catalogue: readonly string[]): string[];
