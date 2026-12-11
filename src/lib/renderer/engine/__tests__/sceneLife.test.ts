import { describe, expect, it, vi } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { createSceneLife, type SceneLifeModel } from '../sceneLife';
import { BIRD_KIT_IDS } from '../wildlifeScene';
import { FIGURE_KIT_IDS } from '../figuresScene';
import { COACH_LAUNCH_MESH_ID } from '../../plan/coachLaunch';

const straight = (): RouteCurve => new RouteCurve(Array.from({ length: 21 }, (_, i) => vec3(0, 0, -i * 100)));
const telemetry = () => ({
  wildlife: { total: 0, drawn: 0, scattered: 0, kitFailed: 0, near: [] },
  coachLaunch: { visible: false, s: 0, lateral: 0, gapM: 0, kitFailed: false },
  figures: { total: 0, drawn: 0, parts: 0, kitFailed: 0, near: [], startVenue: null },
});
const model: SceneLifeModel = {
  positions: new Float32Array(9),
  normals: new Float32Array(9),
  indices: new Uint16Array([0, 1, 2]),
  colors: new Float32Array(12),
  baseColor: [1, 1, 1, 1],
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('scene life (#1146)', () => {
  it('registers the birds, launch and figure parts, then draws them each frame', async () => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'medium', telemetry: t,
      towpathForProgress: (_p, side) => (side === 'right' ? { offsetMeters: 24, kind: 'foot' } : null),
    });
    const register = vi.fn();
    const setInstances = vi.fn();
    life.loadKits(async () => model, { register }, () => false);
    await flush();
    const ids = register.mock.calls.map((c) => (c[0] as { id: string }).id);
    expect(ids).toEqual(expect.arrayContaining([COACH_LAUNCH_MESH_ID, ...Object.values(BIRD_KIT_IDS), ...Object.values(FIGURE_KIT_IDS)]));
    life.update({ time: 0, boatS: 0, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
    life.update({ time: 0.5, boatS: 2, direction: 1, structuredWorkout: true, finished: false }, { setInstances });
    expect(t.coachLaunch.visible).toBe(true);
    expect(t.figures.drawn).toBeGreaterThan(0);
    expect(setInstances).toHaveBeenCalledWith(FIGURE_KIT_IDS.head, expect.any(Array));
  });

  it('a club at the start brings its people and its stage, pontoon, launch and rack', () => {
    const t = telemetry();
    const life = createSceneLife({
      routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'low', telemetry: t,
      waterEdgesForProgress: () => ({ left: 12, right: 12 }),
    });
    const furniture = life.startVenueFurniture([{ modelId: 'r-153-newell-boathouse', progress: 0.01, bankSide: 'left' }]);
    expect(furniture.map((f) => f.id)).toEqual(['a03-pontoon-floating-dock', 'a08-umpire-launch', 'b04-boat-rack-outdoor']);
    expect(t.figures.startVenue).toEqual({ name: 'Newell Boathouse', side: 'left', source: 'venue-kit' });
    expect(t.figures.total).toBe(4);
    expect(life.startVenueFurniture([])).toEqual([]);
  });

  it('a kit that fails to load is counted, and a disposed scene registers nothing', async () => {
    const t = telemetry();
    const life = createSceneLife({ routeCurve: straight(), totalDistanceMeters: 2000, routeKey: 'r', tier: 'medium', telemetry: t });
    life.loadKits(() => Promise.reject(new Error('404')), { register: vi.fn() }, () => false);
    await flush();
    expect(t.wildlife.kitFailed).toBe(2);
    expect(t.coachLaunch.kitFailed).toBe(true);
    const register = vi.fn();
    life.loadKits(async () => model, { register }, () => true);
    await flush();
    expect(register).not.toHaveBeenCalled();
  });
});
