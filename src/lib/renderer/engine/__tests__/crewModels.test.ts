import { describe, expect, it } from 'vitest';
import { mat4 } from '../../math/mat4';
import { createPuppetPose } from '../../plan/puppetRig';
import { crewGlbFor } from '../assetStreaming';
import { createCrews, createShadowCasters, crewModelFile, crewModelsFor } from '../crewModels';
import { scullInstance, type BoatScullPrimitive } from '../scullPosing';

const part = (nodeName: string): BoatScullPrimitive => ({
  id: nodeName, nodeName, nodeWorld: mat4(), visible: true, instances: [], player: mat4(), ghost: scullInstance(),
  playerPainted: { model: mat4(), paint: undefined }, extraGhosts: [], fleet: [], remoteFleet: [],
});

describe('crewModelFile', () => {
  it('names the lighter models beside the near one', () => {
    const near = crewGlbFor('neutral', 'male', 'high');
    expect((['near', 'mid', 'far', 'shadow'] as const).map((m) => crewModelFile(near, m))).toEqual([
      'scull-puppet-neutral.glb', 'scull-puppet-neutral.lod1.glb', 'scull-puppet-neutral-far.glb', 'scull-puppet-neutral-shadow.glb',
    ]);
  });

  it('has no middle model where the near one is the light one', () => {
    const near = crewGlbFor('female', 'female', 'medium');
    expect(crewModelFile(near, 'near')).toBe('scull-puppet-female.lod1.glb');
    expect(crewModelFile(near, 'mid')).toBeNull();
    expect(crewModelFile(near, 'far')).toBe('scull-puppet-female-far.glb');
  });

  it('has none for the first crews', () => {
    expect(crewModelFile(crewGlbFor(null, 'male', 'high'), 'shadow')).toBeNull();
  });
});

it('loads the near model alone without boat-lod', () => {
  expect(crewModelsFor(false)).toEqual(['near']);
  expect(crewModelsFor(true)).toEqual(['near', 'mid', 'far', 'shadow']);
});

it('the two crews share no model', () => {
  const { own, alt } = createCrews();
  expect(new Set([own.near, own.mid, own.far, own.shadow, alt.near, alt.mid, alt.far, alt.shadow]).size).toBe(8);
});

describe('createShadowCasters', () => {
  const pose = (x: number) => {
    const boatTrs = mat4();
    boatTrs[12] = x;
    return { boatTrs, sweep: 0, stroke: createPuppetPose() };
  };

  it('casts each boat once from every part, in matrices it keeps', () => {
    const parts = [part('Hull'), part('Deck')];
    const casters = createShadowCasters(parts);
    const frame = (...xs: number[]) => {
      casters.begin();
      for (const x of xs) casters.cast(pose(x));
      return parts.map((p) => p.instances.slice());
    };
    const first = frame(3, 7);
    expect(first.map((list) => list.map((m) => (m instanceof Float32Array ? m[12] : null)))).toEqual([[3, 7], [3, 7]]);
    const second = frame(5);
    expect(second.map((list) => list.length)).toEqual([1, 1]);
    expect(second[0]![0]).toBe(first[0]![0]);
  });
});
