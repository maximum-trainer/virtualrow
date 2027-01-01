import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { decodeModelGlb } from '../../../scenery/glbDecodeWorker';
import { DEFAULT_ROWER_APPEARANCE } from '../../../adapters/rowerAppearanceService';
import { mat4, mat4Identity } from '../../math/mat4';
import { BODY_PALETTE, OAR_BLADE_PALETTE, SHORTS_PALETTE, SKIN_PALETTE, TOP_PALETTE, TRIM_PALETTE } from '../../../scene/rowerAppearance';
import { boatHexToRgba, hexToRgba, isCrewNodeVisible, paletteFromPreference } from '../crewPalette';
import { LAUNCH_COCKPIT_M } from '../coachLaunch';
import { UV_SKIN, UV_WOOD_FINE } from '../scullSurfaceUvs';
import { COACH_PARTS, COACH_SHOULDER_M, alike, buildCoachMeshes, coachArmTransform, coachPalette, coachPartOf, coachSlotOf, megaphoneRaise, type CoachMesh, type CoachPart } from '../coachCrew';

const FIGURES = ['neutral', 'female', 'male'] as const;
const RED = '#C8102E';
const load = async (figure: (typeof FIGURES)[number], look: 'puppet' | 'human' = 'puppet') => {
  const { primitives } = await decodeModelGlb(new Uint8Array(readFileSync(`public/assets/boat/coach-launch-${figure}.glb`)), true);
  const rower = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, figure, look });
  return { primitives, rower, meshes: buildCoachMeshes(primitives, coachPalette(rower, figure)) };
};
const bounds = (m: CoachMesh) => [0, 1, 2].map((k) => {
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = k; i < m.positions.length; i += 3) { lo = Math.min(lo, m.positions[i]!); hi = Math.max(hi, m.positions[i]!); }
  return { lo, hi };
});
const codes = (m: CoachMesh): Set<number> => new Set(Array.from(m.uvs).filter((_, i) => i % 3 === 2).map((c) => Math.round(c * 100) / 100));

describe('the coach in the crew\'s style', () => {
  it.each(FIGURES)('%s: three meshes, the coach upright in a launch that floats', async (figure) => {
    const { meshes } = await load(figure);
    expect([...meshes.keys()].sort()).toEqual([...COACH_PARTS].sort());
    for (const m of meshes.values()) {
      expect(m.uvs.length).toBe(m.positions.length);
      expect(m.colors.length / 4).toBe(m.positions.length / 3);
      for (let i = 0; i < m.normals.length; i += 3) expect(Math.hypot(m.normals[i]!, m.normals[i + 1]!, m.normals[i + 2]!)).toBeCloseTo(1, 2);
    }
    const [bx, by, bz] = bounds(meshes.get('body')!);
    expect(Math.abs(by!.lo)).toBeLessThan(0.02);
    expect(by!.hi).toBeGreaterThan(1.6);
    expect(by!.hi).toBeLessThan(1.85);
    // Within the cockpit whichever way they turn.
    expect(Math.max(bx!.hi, -bx!.lo, bz!.hi, -bz!.lo)).toBeLessThan(LAUNCH_COCKPIT_M.zHalf);
    const [lx, ly, lz] = bounds(meshes.get('launch')!);
    expect(ly!.lo).toBeLessThan(-0.1);
    expect(lx!.hi - lx!.lo).toBeLessThan(2);
    expect(lz!.hi - lz!.lo).toBeGreaterThan(5);
    // It faces -Z, bow first and bell first.
    expect(bounds(meshes.get('arm')!)[2]!.lo).toBeLessThan(-0.45);
  });

  it('takes the club\'s colours: belt, megaphone, life jacket and stripe match the blades', async () => {
    for (const node of ['Hat_Boonie_Belt_Accent', 'Megaphone_Rim_Accent', 'Jacket_Life_Accent', 'Launch_Stripe_Accent']) expect(coachSlotOf(node), node).toBe('oarBlade');
    expect(coachSlotOf('Hat_Boonie_Patch_Trim')).toBe('trim');
    expect(coachSlotOf('Launch_Planks_Deck')).toBe('deck');
    expect(coachSlotOf('LeftArm_Fore_Jacket')).toBe('top');
    for (const node of ['Launch_Hull', 'Megaphone_Horn', 'Jacket_Belt']) expect(coachSlotOf(node), node).toBeUndefined();
    const { meshes, rower } = await load('neutral');
    expect(rower.oarBlade).toEqual(boatHexToRgba(RED));
    const has = (part: CoachPart, c: readonly number[]): boolean => {
      const { colors } = meshes.get(part)!;
      for (let i = 0; i < colors.length; i += 4) if ([0, 1, 2].every((k) => Math.abs(colors[i + k]! - c[k]!) < 1e-4)) return true;
      return false;
    };
    for (const part of COACH_PARTS) expect(has(part, rower.oarBlade!), part).toBe(true);
    expect(has('launch', rower.deck!)).toBe(true);
  });

  it('law: the coach never wears the rower\'s shirt colour, and turns a two-colour kit over', () => {
    const id = (p: readonly { id: string }[]) => fc.constantFrom(...p.map((o) => o.id));
    fc.assert(fc.property(id(TOP_PALETTE), id(SHORTS_PALETTE), id(TRIM_PALETTE), (top, shorts, trim) => {
      const rower = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, top, shorts, trim });
      const coach = coachPalette(rower, 'neutral');
      expect(alike(coach.top, rower.top)).toBe(false);
      expect(coach.shorts).toEqual(rower.top);
      if (!alike(rower.shorts, rower.top)) expect(coach.top).toEqual(rower.shorts);
    }));
  });

  it('is walnut or tan, and another tone than a rower of the same', () => {
    const body = (patch: object) => {
      const rower = paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, ...patch });
      return { rower: rower.body, coach: coachPalette(rower, 'neutral').body };
    };
    expect(body({ look: 'puppet' }).coach).toEqual(boatHexToRgba('#9C6A44'));
    expect(body({ look: 'human' }).coach).toEqual(boatHexToRgba('#976341'));
    for (const o of BODY_PALETTE) expect(body({ look: 'puppet', body: o.id }).coach, o.id).not.toEqual(body({ look: 'puppet', body: o.id }).rower);
    for (const o of SKIN_PALETTE) expect(body({ look: 'human', skin: o.id }).coach, o.id).not.toEqual(body({ look: 'human', skin: o.id }).rower);
  });

  it.each(FIGURES)('%s: wears a boonie no rower can choose', async (figure) => {
    const { primitives, rower } = await load(figure);
    const hats = primitives.map((p) => p.nodeName ?? '').filter((n) => n.startsWith('Hat_'));
    expect(new Set(hats)).toEqual(new Set(['Hat_Boonie_Crown', 'Hat_Boonie_Brim', 'Hat_Boonie_Belt_Accent', 'Hat_Boonie_Patch_Trim']));
    for (const n of hats) expect(isCrewNodeVisible(n, coachPalette(rower, figure)), n).toBe(true);
  });

  it('law: the hat\'s belt stands out on it, whatever the blades\' colour; the hat is white where it can be', () => {
    expect(coachSlotOf('Hat_Boonie_Crown')).toBe('hat');
    expect(coachSlotOf('Hat_Boonie_Brim')).toBe('hat');
    fc.assert(fc.property(fc.constantFrom(...OAR_BLADE_PALETTE), (blade) => {
      const { hat } = coachPalette(paletteFromPreference({ ...DEFAULT_ROWER_APPEARANCE, oarBlade: blade.id }), 'neutral');
      expect(alike(hat, hexToRgba(blade.hex)), blade.id).toBe(false);
      if (!alike(hexToRgba('#F2F2F0'), hexToRgba(blade.hex))) expect(hat).toEqual(hexToRgba('#F2F2F0'));
    }));
  });

  it('is a carved puppet beside a puppet, and a person beside a person', async () => {
    expect(codes((await load('male', 'puppet')).meshes.get('body')!)).toContain(Math.round(UV_WOOD_FINE * 100) / 100);
    const person = codes((await load('male', 'human')).meshes.get('body')!);
    expect(person).toContain(UV_SKIN);
    expect(person).not.toContain(Math.round(UV_WOOD_FINE * 100) / 100);
  });

  it('the arm turns about the shoulder: the megaphone comes to the mouth and drops clear of the chest', async () => {
    const { meshes } = await load('male');
    const out = mat4();
    const body = mat4Identity(mat4());
    const at = (raise: number, p: readonly number[]) => {
      coachArmTransform(out, body, raise);
      return [0, 1, 2].map((k) => out[k]! * p[0]! + out[4 + k]! * p[1]! + out[8 + k]! * p[2]! + out[12 + k]!);
    };
    fc.assert(fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (raise) => {
      at(raise, COACH_SHOULDER_M).forEach((q, k) => expect(q).toBeCloseTo(COACH_SHOULDER_M[k]!, 5));
    }));
    const bell = [0, bounds(meshes.get('arm')!)[1]!.hi - 0.12, -0.5];
    at(1, bell).forEach((q, k) => expect(q).toBeCloseTo(bell[k]!, 5));
    expect(at(0, bell)[1]!).toBeLessThan(bell[1]! - 0.25);
    // The mouthpiece and the grip stay in front of the chest (0.13 m deep at most).
    for (const p of [[0, 1.508, -0.112], [0, 1.40, -0.23]]) for (const raise of [0, 0.25, 0.5, 0.75]) expect(at(raise, p)[2]!).toBeLessThan(-0.115);
    expect([megaphoneRaise(0.25), megaphoneRaise(1.4)]).toEqual([0, 1]);
  });

  it('sorts nodes by what moves them', () => {
    expect(['Launch_Wheel', 'Megaphone_Horn', 'RightHand_Joint', 'RightArm_Fore_Jacket', 'LeftHand_Wood', 'RightFoot', 'Head_Wood'].map(coachPartOf)).toEqual(['launch', 'arm', 'arm', 'arm', 'body', 'body', 'body']);
  });
});
