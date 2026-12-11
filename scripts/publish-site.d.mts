export const PAGES: readonly (readonly [string, string])[];
export const DERIVATIVE_WIDTHS: readonly number[];
export function pngSize(file: string): { width: number; height: number };
export function imageProblems(html: string, docsDir: string): string[];
export function galleryFiles(contentPath: string): string[];
export function publish(opts: { buildDir: string; docsDir: string; images?: boolean }): Promise<void>;
