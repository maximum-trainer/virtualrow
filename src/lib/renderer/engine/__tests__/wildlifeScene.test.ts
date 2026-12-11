import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { mat4 } from '../../math/mat4';
import { BIRD_KIT_IDS, WILDLIFE_DRAW_AHEAD_M, birdMatrix, createWildlifeScene, routeFrameMatrix } from '../wildlifeScene';
import { makeBird } from '../../../scenery/wildlife';

// A straight 2 km course along −z (the engine's forward).
const straight = (): RouteCurve => new RouteCurve(Array.from({ length: 21 }, (_, i) => vec3(0, 0, -i * 100)));

describe('wildlife scene (#1146 FR2)', () => {
  it('places a bird on the water, d off the line on the placeBoat +lateral side, facing its heading', () => {
    const curve = straight();
    const scratch = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    const m = Array.from(birdMatrix(mat4(), curve, 2000, makeBird('duck', 500, 4, 0.25), 0, scratch));
    const at = (i: number): number => m[i] ?? Number.NaN;
    // Tangent −z: placeBoat's +lateral side, (−t.z, t.x), is +x.
    expect(at(12)).toBeCloseTo(4, 3);
    expect(at(14)).toBeCloseTo(-500, 0);
    expect(Math.abs(at(13))).toBeLessThan(0.05);
    // A rotation scaled from the kit's millimetres to metres: a 580 mm duck is 0.58 m.
    expect(Math.hypot(at(0), at(2))).toBeCloseTo(0.001, 9);
    expect(at(0) * at(8) + at(2) * at(10)).toBeCloseTo(0, 9);
    expect(at(5)).toBeCloseTo(0.001, 9);
  });

  it('draws only the birds near the boat, under the instance cap', () => {
    const scene = createWildlifeScene(straight(), 2000, 'rownative-142');
    const out = scene.update(0, 0, 0);
    const drawn = [...out.values()].reduce((n, l) => n + l.length, 0);
    const near = scene.birds.filter((b) => b.s <= WILDLIFE_DRAW_AHEAD_M).length;
    expect(drawn).toBe(near);
    expect(drawn).toBeLessThan(scene.birds.length);
    expect([...out.keys()].sort()).toEqual(Object.values(BIRD_KIT_IDS).sort());
  });

  it('Scenario: Birds scatter, through the scene (a duck 20 m ahead moves off the line within 1 s)', () => {
    const scene = createWildlifeScene(straight(), 2000, 'empty');
    scene.birds.length = 0;
    const duck = scene.place('duck', 300, 20, 0);
    let boatS = 300;
    let enteredAt = -1;
    for (let t = 0; t < 6; t += 1 / 60) {
      scene.update(boatS, t, 1 / 60);
      if (enteredAt < 0 && scene.telemetry.near[0] && scene.telemetry.near[0].gapM <= 15) enteredAt = t;
      if (enteredAt >= 0 && t >= enteredAt + 1) break;
      boatS += 4 / 60;
    }
    expect(enteredAt).toBeGreaterThanOrEqual(0);
    expect(Math.abs(duck.d)).toBeGreaterThan(1);
    expect(scene.telemetry.scattered).toBe(1);
  });
});

describe('routeFrameMatrix (#1146 FR4, shared with the birds)', () => {
  it('turns a model round with the heading: π faces back down the course', () => {
    const scratch = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    const fwd = Array.from(routeFrameMatrix(mat4(), straight(), 2000, 100, -10, 0, 0, scratch));
    const back = Array.from(routeFrameMatrix(mat4(), straight(), 2000, 100, -10, Math.PI, 0, scratch));
    // +X of the model points along the course (−z) at heading 0 and +z at π.
    expect(fwd[2]).toBeCloseTo(-0.001, 9);
    expect(back[2]).toBeCloseTo(0.001, 9);
    // A parent frame in metres asks for scale 1.
    expect(routeFrameMatrix(mat4(), straight(), 2000, 100, -10, 0, 0, scratch, 1)[2]).toBeCloseTo(-1, 6);
    // −10: the opposite side to placeBoat's positive lateral (−x here).
    expect(fwd[12]).toBeCloseTo(-10, 3);
  });
});
