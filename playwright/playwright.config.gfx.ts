import { defineConfig } from '@playwright/test';
import ci from './playwright.config.ci';

/**
 * The graphics-quality lab (docs/graphics-quality-lab.md): photographs frozen
 * frames per shot and flag variant on a hardware GPU. Local only, never CI —
 * the GPU jobs are gated off and a baseline is a picture of one machine.
 *
 * Inherits the CI config's built bundle and base path, so the frames are of
 * what a rower loads, not of the dev server.
 */
export default defineConfig({
  ...ci,
  testDir: './tests/gfx',
  testMatch: '**/*.spec.ts',
  projects: [{ name: 'gfx' }],
  // One browser at a time: two WebGPU pages share one GPU, and the cost
  // samples would measure each other.
  workers: 1,
  retries: 0,
  reporter: [['list']],
});
