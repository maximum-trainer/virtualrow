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
export const REFRESH_FRESH_DAYS: number;
export const REFRESH_STALE_DAYS: number;
export interface PublishedBundle {
  readonly bakedAt: string;
  readonly sourceSha: string;
}
export type RefreshReason = 'new' | 'unpublished' | 'edited' | 'stale';
export function refreshPlan(input: {
  readonly catalogue: readonly string[];
  readonly published: Readonly<Record<string, PublishedBundle>>;
  readonly known: readonly string[] | null;
  readonly sourceShas: Readonly<Record<string, string>>;
  readonly now?: number;
  readonly freshDays?: number;
  readonly staleDays?: number;
}): { order: { id: string; reason: RefreshReason }[]; omitted: Record<string, string> };
