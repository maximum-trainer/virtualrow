export interface BundleLayers {
  waterway: boolean;
  landscape: boolean;
  elevation: boolean;
}
export function layersOf(bundle: unknown): BundleLayers;
export function isDowngrade(fresh: unknown, published: unknown): boolean;
export function keepComplete(outDir: string, existingDir: string): string[];
export function nextCourse(apiBaseUrl: string | undefined, fetchImpl?: typeof fetch): Promise<string | null>;
