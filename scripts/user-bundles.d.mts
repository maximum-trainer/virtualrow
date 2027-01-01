/** Types for the #1713 user-bundles workflow helper, consumed by src/__tests__/userBundles.test.ts. */

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function fetchQueue(options: {
  apiBaseUrl: string;
  token: string;
  outDir: string;
  limit?: number;
  fetchImpl?: FetchLike;
  log?: (message: string) => void;
}): Promise<string[]>;

export function failureReason(report: { reason?: string; errors?: { source?: string; message?: string }[] }): string;

export function uploadBakes(options: {
  apiBaseUrl: string;
  token: string;
  outDir: string;
  report: { courseId: string; status: string; reason?: string; chunks?: number; errors?: { source?: string; message?: string }[] }[];
  fetchImpl?: FetchLike;
  log?: (message: string) => void;
}): Promise<{ uploaded: number; failed: number; errors: number }>;
