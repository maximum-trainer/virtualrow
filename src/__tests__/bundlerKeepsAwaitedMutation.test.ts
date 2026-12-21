// @vitest-environment node
/**
 * The production bundler must not fold a flag that is written after an `await`.
 *
 * `createBoatPass` returns `boatVisible = { value: true }` and draws its
 * placeholder hull only `if (boatVisible.value)`; `scullPosing` sets it to
 * false once the authored scull is loaded. `rideScene` receives the pass out
 * of `await Promise.all([...])`, and Rollup 4.53 lost track of mutations to
 * objects that pass through an `await`: it treated the flag as constant,
 * deleted the `if`, and every build drew the placeholder box around the
 * scull (and dropped the placeholder ghost entirely). Unit tests run the
 * source, so only a check on the bundler itself can see it. Fixed by Rollup
 * 4.71; this keeps a lockfile change from bringing it back.
 */
import { describe, expect, it } from 'vitest';
import { rollup } from 'rollup';

const PASS = `
export const make = (draw) => {
  const vis = { value: true };
  const ghost = { value: false };
  return {
    vis,
    ghost,
    encode() {
      if (vis.value) draw('boat');
      if (ghost.value) draw('ghost');
    },
  };
};
`;

const SCENE = `
import { make } from 'pass';
const passes = [];
const createPosing = ({ boatPass }) => ({
  pose() {
    boatPass.vis.value = !globalThis.loaded;
    boatPass.ghost.value = !!globalThis.ghost;
  },
});
export const scene = async () => {
  const [pass] = await Promise.all([make((name) => console.log(name))]);
  passes.push(pass);
  const posing = createPosing({ boatPass: pass });
  return () => {
    posing.pose();
    for (const p of passes) p.encode();
  };
};
`;

const bundle = async (): Promise<string> => {
  const build = await rollup({
    input: 'scene',
    plugins: [
      {
        name: 'virtual',
        resolveId: (id) => (id === 'scene' || id === 'pass' ? id : null),
        load: (id) => (id === 'scene' ? SCENE : id === 'pass' ? PASS : null),
      },
    ],
  });
  const { output } = await build.generate({ format: 'esm' });
  return output[0].code;
};

describe('the bundler keeps a flag written after an await', () => {
  it('keeps the placeholder boat behind its visibility flag', async () => {
    expect(await bundle()).toMatch(/if \(vis\.value\)/);
  });

  it('keeps the ghost draw a later write can turn on', async () => {
    expect(await bundle()).toMatch(/if \(ghost\.value\)/);
  });
});
