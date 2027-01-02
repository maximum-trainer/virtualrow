/** Types for the local-Worker regatta runner (scripts/local-race-worker.mjs). */

export type RaceLocalOptions = {
  spec: boolean;
  build: boolean;
  bots: number;
  race: string | null;
  workerPort: number;
  appPort: number;
};

export const SPEC: string;
export function parseArgs(argv: string[]): RaceLocalOptions;
export function apiBase(port: number): string;
export function appUrl(port: number): string;
export function migrateArgs(): string[];
export function wranglerDevArgs(port: number, presenceKey: string, tokenKey?: string): string[];
export function appBuildEnv(workerPort: number, env?: Record<string, string | undefined>): Record<string, string | undefined>;
export function specEnv(opts: RaceLocalOptions, outDir: string, env?: Record<string, string | undefined>): Record<string, string | undefined>;
export function defaultOutDir(now?: Date): string;
export function workerDepsMissing(workerDir: string, exists: (p: string) => boolean): boolean;
export function workerDir(env?: Record<string, string | undefined>, root?: string): string;
export function isWorkerCheckout(dir: string, exists: (p: string) => boolean): boolean;
