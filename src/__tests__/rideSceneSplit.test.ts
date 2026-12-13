/**
 * #1141 FR1 / AC — `rideScene.ts` had grown past 4,000 lines. Scull posing,
 * the frame uniforms and asset streaming each live in a module of their own
 * (with the course placement, render targets, frame record and ghost
 * overlays beside them), and the scene that wires them stays under 1,500
 * lines.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ENGINE = path.resolve(__dirname, '../lib/renderer/engine');
const lines = (file: string): number => fs.readFileSync(path.join(ENGINE, file), 'utf8').split('\n').length - 1;

describe('rideScene split (#1141 FR1)', () => {
  it('rideScene.ts is under 1,500 lines', () => {
    expect(lines('rideScene.ts')).toBeLessThan(1500);
  });

  it.each(['scullPosing.ts', 'frameUniforms.ts', 'assetStreaming.ts'])('%s is its own module with its own tests', (file) => {
    expect(fs.existsSync(path.join(ENGINE, file))).toBe(true);
    expect(fs.existsSync(path.join(ENGINE, '__tests__', file.replace(/\.ts$/, '.test.ts')))).toBe(true);
    // The scene imports it rather than keeping a copy of its code.
    const scene = fs.readFileSync(path.join(ENGINE, 'rideScene.ts'), 'utf8');
    expect(scene).toContain(`from './${file.replace(/\.ts$/, '')}'`);
  });
});
