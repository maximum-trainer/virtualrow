import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BANK_PLANT_IDS, BRIDGE_DETAIL_IDS, LAUNCH_HULL_IDS, MOORED_HULL_IDS, PYLON_IDS, RIDGE_IDS, TREELINE_IDS, WOODHILL_IDS, farRungSuffix, ownFarSuffix, sceneryAssetDirFor, sceneryFolderFor } from '../sceneryFolder';
import { existsSync } from 'node:fs';

describe('sceneryFolderFor', () => {
  it('serves the kit tiers by their letter', () => {
    expect(sceneryFolderFor('a08-umpire-launch')).toBe('tier-a');
    expect(sceneryFolderFor('e04-english-oak')).toBe('tier-e');
    expect(sceneryFolderFor('l01-barnes-bridge')).toBe('tier-l');
  });

  it('serves the #1146 wildlife and people kit from tier-w', () => {
    expect(sceneryFolderFor('w01-mallard-duck')).toBe('tier-w');
    expect(sceneryFolderFor('w02-mute-swan')).toBe('tier-w');
  });

  it('serves generated, OSM and mountain models from their own folders', () => {
    expect(sceneryFolderFor('r-142-weeks-footbridge')).toBe('tier-r/142');
    expect(sceneryFolderFor('d-osm-terrace-small')).toBe('tier-d-osm');
    expect(sceneryFolderFor('m-03')).toBe('tier-m');
  });

  it('falls back to tier-a for an unknown letter', () => {
    expect(sceneryFolderFor('z99-unknown')).toBe('tier-a');
  });
});

describe('sceneryAssetDirFor (foliage-cards)', () => {
  const cards = new Set(['e01-london-plane', 'e01-london-plane-autumn']);

  it('loads a tree with a card build from flora/tree-cards while the flag is on', () => {
    expect(sceneryAssetDirFor('e01-london-plane', true, cards)).toBe('flora/tree-cards');
    expect(sceneryAssetDirFor('e01-london-plane-autumn', true, cards)).toBe('flora/tree-cards');
  });

  it('keeps the CAD tree with the flag off, and any model without a card build', () => {
    expect(sceneryAssetDirFor('e01-london-plane', false, cards)).toBe('scenery/tier-e');
    expect(sceneryAssetDirFor('e11-reed-bed-clump', true, cards)).toBe('scenery/tier-e');
    expect(sceneryAssetDirFor('d-osm-house', true, cards)).toBe('scenery/tier-d-osm');
  });
});

describe('sceneryAssetDirFor (kit-facades)', () => {
  const none = new Set<string>();

  it('loads an OSM building from its facade build while the flag is on', () => {
    expect(sceneryAssetDirFor('d-osm-house-large', false, none, true)).toBe('buildings/facades');
    expect(sceneryAssetDirFor('d-osm-apartments-small', false, none, true)).toBe('buildings/facades');
  });

  it('keeps the kit building with the flag off, and every other model', () => {
    expect(sceneryAssetDirFor('d-osm-house-large', false, none, false)).toBe('scenery/tier-d-osm');
    expect(sceneryAssetDirFor('d-osm-house-large', false, none)).toBe('scenery/tier-d-osm');
    expect(sceneryAssetDirFor('d-gb-01-terrace-brick', false, none, true)).toBe('scenery/tier-d');
    expect(sceneryAssetDirFor('e01-london-plane', true, new Set(['e01-london-plane']), true)).toBe('flora/tree-cards');
  });

  it('ships every rung of every OSM building in the facade build', () => {
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    // `building-far`: a far rung is drawn only where it fits that build's
    // silhouette, and the streamer asks only for the ones listed, so it is
    // not a rung the facade build must mirror.
    const kit = readdirSync(join(assets, 'scenery/tier-d-osm')).filter((f) => f.endsWith('.glb') && !f.endsWith('.far.glb'));
    const facades = new Set(readdirSync(join(assets, 'buildings/facades')));
    expect(kit.length).toBeGreaterThan(0);
    expect(kit.filter((f) => !facades.has(f))).toEqual([]);
  });
});

describe('sceneryAssetDirFor (kit-ridges)', () => {
  const none = new Set<string>();

  it('loads the backdrop hills from their ridge build while the flag is on', () => {
    expect(sceneryAssetDirFor('f46-hill-ridge-far', false, none, false, true)).toBe('backdrop/ridges');
    expect(sceneryAssetDirFor('f10-ridge-rolling-meadow', false, none, false, true)).toBe('backdrop/ridges');
  });

  it('keeps the kit hills with the flag off, and every other tier-f model', () => {
    expect(sceneryAssetDirFor('f46-hill-ridge-far', false, none, false, false)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('f46-hill-ridge-far', false, none)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('f11-hillside-wooded', false, none, false, true)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('d-osm-house-large', false, none, true, true)).toBe('buildings/facades');
  });

  it('ships every rung the kit has for each rebuilt hill', () => {
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const ridges = new Set(readdirSync(join(assets, 'backdrop/ridges')));
    for (const id of RIDGE_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !ridges.has(f))).toEqual([]);
    }
  });
});

// `treeline-cards`: the treeline strip as leaf cards over solid cores
// (scripts/build-treeline-cards.mjs), which `kit-treeline`'s ellipsoids
// could not give it: from 50-70 m they read as topiary.
describe('sceneryAssetDirFor (treeline-cards)', () => {
  const none = new Set<string>();
  const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');

  it('loads the treeline strip from its card build while the flag is on, over kit-treeline', () => {
    expect(sceneryAssetDirFor('f45-treeline-strip', false, none, false, false, 'cards')).toBe('backdrop/treeline-cards');
    expect(sceneryAssetDirFor('f46-hill-ridge-far', false, none, false, false, 'cards')).toBe('scenery/tier-f');
  });

  it('ships every rung the kit has, none with more triangles than the kit rung', async () => {
    const { glbTriangleCount } = await import('../../../utils/glbBounds');
    for (const id of TREELINE_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      for (const f of rungs) {
        const kit = glbTriangleCount(readFileSync(join(assets, 'scenery/tier-f', f)));
        expect(glbTriangleCount(readFileSync(join(assets, 'backdrop/treeline-cards', f))), f).toBeLessThanOrEqual(kit);
      }
    }
  });

  it('names the shared leaf atlas, at a path that resolves from the strip\'s folder', () => {
    const glb = readFileSync(join(assets, 'backdrop/treeline-cards', 'f45-treeline-strip.glb'));
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as { images: { uri: string }[] };
    const uri = json.images[0]!.uri;
    expect(new URL(uri, 'https://x/a/backdrop/treeline-cards/f45-treeline-strip.glb').pathname).toBe('/a/flora/leaf-cards.png');
  });
});

// `woodhill-cards`: the wooded hillside as leaf cards over solid cores
// (scripts/build-woodhill-cards.mjs); `kit-woodhill`'s smooth crowns read as
// a pile of green balls on the phone (svp237).
describe('sceneryAssetDirFor (woodhill-cards)', () => {
  const none = new Set<string>();
  const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');

  it('loads the woodhill from its card build while the flag is on, over kit-woodhill', () => {
    expect(sceneryAssetDirFor('f11-hillside-wooded', false, none, false, false, false, 'cards')).toBe('backdrop/woodhill-cards');
    expect(sceneryAssetDirFor('f11-hillside-wooded', false, none, false, false, false, true)).toBe('backdrop/woodhill');
    expect(sceneryAssetDirFor('f45-treeline-strip', false, none, false, false, false, 'cards')).toBe('scenery/tier-f');
  });

  it('serves every rung the kit has, and names the shared atlas from its folder', () => {
    for (const f of readdirSync(join(assets, 'scenery/tier-f')).filter((n) => n.startsWith('f11-hillside-wooded.'))) {
      expect(readdirSync(join(assets, 'backdrop/woodhill-cards'))).toContain(f);
    }
    const glb = readFileSync(join(assets, 'backdrop/woodhill-cards', 'f11-hillside-wooded.glb'));
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as { images: { uri: string }[] };
    expect(new URL(json.images[0]!.uri, 'https://x/a/backdrop/woodhill-cards/f11-hillside-wooded.glb').pathname).toBe('/a/flora/leaf-cards.png');
  });
});

describe('sceneryAssetDirFor (kit-treeline)', () => {
  const none = new Set<string>();

  it('loads the treeline strip from its wood-edge build while the flag is on, and only it', () => {
    expect(sceneryAssetDirFor('f45-treeline-strip', false, none, false, false, true)).toBe('backdrop/treeline');
    expect(sceneryAssetDirFor('f45-treeline-strip', false, none, false, false, false)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('f45-treeline-strip', false, none)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('f46-hill-ridge-far', false, none, false, true, true)).toBe('backdrop/ridges');
  });

  it('ships every rung the kit has, none with more triangles than the kit rung it replaces', async () => {
    const { glbTriangleCount } = await import('../../../utils/glbBounds');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/treeline')));
    for (const id of TREELINE_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const kit = glbTriangleCount(readFileSync(join(assets, 'scenery/tier-f', f)));
        expect(glbTriangleCount(readFileSync(join(assets, 'backdrop/treeline', f))), f).toBeLessThanOrEqual(kit);
      }
    }
  });
});

describe('sceneryAssetDirFor (kit-woodhill)', () => {
  const none = new Set<string>();

  it('loads the wooded hillside from its build while the flag is on, and only it', () => {
    expect(sceneryAssetDirFor('f11-hillside-wooded', false, none, false, false, false, true)).toBe('backdrop/woodhill');
    expect(sceneryAssetDirFor('f11-hillside-wooded', false, none, false, false, false, false)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('f45-treeline-strip', false, none, false, false, false, true)).toBe('scenery/tier-f');
  });

  it('ships every rung the kit has, inside the kit rung\'s triangle count and the envelope the relief planner scales by', async () => {
    const { glbTriangleCount, readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/woodhill')));
    for (const id of WOODHILL_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const kitBytes = readFileSync(join(assets, 'scenery/tier-f', f));
        const bytes = readFileSync(join(assets, 'backdrop/woodhill', f));
        expect(glbTriangleCount(bytes), f).toBeLessThanOrEqual(glbTriangleCount(kitBytes));
        // The relief planner sizes each hill by the model's nominal envelope
        // in metres; the kit is authored in millimetres. 1 cm for the
        // tessellation, which can overshoot a curved top by a millimetre.
        const { RELIEF_MODELS } = await import('../../../scenery/horizonRelief');
        const envelope = RELIEF_MODELS['f11-hillside-wooded'];
        const b = readGlbWorldBounds(bytes)!;
        expect(b.max[1]!, f).toBeLessThanOrEqual(envelope.top * 1000 + 10);
        expect(b.x, f).toBeLessThanOrEqual(envelope.length * 1000);
        expect(b.z, f).toBeLessThanOrEqual(envelope.depth * 1000);
      }
    }
  });
});

// `kit-bridge-detail`: the concrete road bridge's LOD0 was a bare 360-triangle
// slab, the biggest object in a bridge frame. Its detailed build stands where
// the kit's does, as long as the span `bridgeSpans.generated.ts` records for
// it, at a bounded triangle cost.
describe('sceneryAssetDirFor (kit-bridge-detail)', () => {
  const none = new Set<string>();

  it('loads the concrete road bridge from its build while the flag is on, and only it', () => {
    expect(sceneryAssetDirFor('c02-bridge-road-concrete', false, none, false, false, false, false, true)).toBe('backdrop/bridge');
    expect(sceneryAssetDirFor('c02-bridge-road-concrete', false, none, false, false, false, false, false)).toBe('scenery/tier-c');
    expect(sceneryAssetDirFor('c03-bridge-truss-steel', false, none, false, false, false, false, true)).toBe('scenery/tier-c');
    // The masonry abutment where a mapped span lands on the bank (#1323 ramps).
    expect(sceneryAssetDirFor('c25-ramp-abutment', false, none, false, false, false, false, true)).toBe('backdrop/bridge');
    expect(sceneryAssetDirFor('c25-ramp-abutment', false, none, false, false, false, false, false)).toBe('scenery/tier-c');
    // The steel cantilever, its deck a concrete slab on steel girders.
    expect(sceneryAssetDirFor('c08-bridge-cantilever', false, none, false, false, false, false, true)).toBe('backdrop/bridge');
    // And the approach embankment, its end held by stone wing walls.
    expect(sceneryAssetDirFor('c26-ramp-embankment', false, none, false, false, false, false, true)).toBe('backdrop/bridge');
  });

  it('ships every rung, at a bounded cost, as long as the kit\'s span and standing on the water', async () => {
    const { glbTriangleCount, readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const { BRIDGE_SPANS } = await import('../../../scenery/bridgeSpans.generated');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/bridge')));
    for (const id of BRIDGE_DETAIL_IDS) {
      const span = BRIDGE_SPANS[id];
      const rungs = readdirSync(join(assets, 'scenery/tier-c')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const kit = readFileSync(join(assets, 'scenery/tier-c', f));
        const bytes = readFileSync(join(assets, 'backdrop/bridge', f));
        // A handful of bridges a course: at most twice the HQ kit rung.
        expect(glbTriangleCount(bytes), f).toBeLessThanOrEqual(2 * Math.max(glbTriangleCount(kit), 3968));
        const b = readGlbWorldBounds(bytes)!;
        if (!span) {
          // A ramp piece is stretched to fit: it keeps the kit piece's envelope,
          // give or take a wing wall's coping standing 0.2 m proud of its end.
          const k = readGlbWorldBounds(kit)!;
          for (const axis of [0, 1, 2] as const) {
            expect(Math.abs(b.min[axis]! - k.min[axis]!), f).toBeLessThanOrEqual(250);
            expect(Math.abs(b.max[axis]! - k.max[axis]!), f).toBeLessThanOrEqual(250);
          }
          continue;
        }
        expect(b.x, f).toBeLessThanOrEqual(span.length * 1000 + 10);
        expect(b.min[1]!, f).toBeGreaterThanOrEqual(-10);
      }
    }
  });
});

describe('sceneryLookFor', () => {
  it('tones tier-E as vegetation, with natural bark only under the flag', async () => {
    const { sceneryLookFor } = await import('../sceneryFolder');
    expect(sceneryLookFor('tier-e', false)).toBe('vegetation');
    expect(sceneryLookFor('tier-e', true)).toBe('vegetation-bark');
  });

  it('leaves tier-F and the rest as before, flag or not', async () => {
    const { sceneryLookFor } = await import('../sceneryFolder');
    for (const flag of [false, true]) {
      expect(sceneryLookFor('tier-f', flag)).toBe('tier-f');
      expect(sceneryLookFor('tier-d-osm', flag)).toBe('none');
    }
  });
});

describe('sceneryLookFor with ramp-turf', () => {
  it('regrasses only the bridge embankment, only under the flag', async () => {
    const { sceneryLookFor } = await import('../sceneryFolder');
    expect(sceneryLookFor('tier-c', false, 'c26-ramp-embankment', true)).toBe('turf');
    expect(sceneryLookFor('tier-c', false, 'c26-ramp-embankment', false)).toBe('none');
    expect(sceneryLookFor('tier-c', false, 'c25-ramp-abutment', true)).toBe('none');
    const { RAMP_EMBANKMENT_MODEL } = await import('../../../scenery/bridgeRamps');
    expect(sceneryLookFor('tier-c', false, RAMP_EMBANKMENT_MODEL, true)).toBe('turf');
  });
});

// `kit-launch-hull`: the umpire / coach launch was a box with rounded corners,
// a crate on the water beside the crew. Its hull build stands where the kit's
// does, in the kit's footprint (5.2 x 1.8 m) and no taller, drawing no more
// than 0.3 m below the waterline, and costs no more triangles than the box did.
describe('sceneryAssetDirFor (kit-launch-hull)', () => {
  const none = new Set<string>();

  it('loads the launch from its hull build while the flag is on, and only it', () => {
    expect(sceneryAssetDirFor('a08-umpire-launch', false, none, false, false, false, false, false, true)).toBe('backdrop/launch');
    expect(sceneryAssetDirFor('a08-umpire-launch', false, none, false, false, false, false, false, false)).toBe('scenery/tier-a');
    expect(sceneryAssetDirFor('a03-pontoon-floating-dock', false, none, false, false, false, false, false, true)).toBe('scenery/tier-a');
  });

  it('ships every rung in the kit\'s footprint, at no more triangles than the kit', async () => {
    const { glbTriangleCount, readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/launch')));
    for (const id of LAUNCH_HULL_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-a')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const kit = readFileSync(join(assets, 'scenery/tier-a', f));
        const bytes = readFileSync(join(assets, 'backdrop/launch', f));
        expect(glbTriangleCount(bytes), f).toBeLessThanOrEqual(glbTriangleCount(kit));
        const b = readGlbWorldBounds(bytes)!;
        const k = readGlbWorldBounds(kit)!;
        expect(Math.max(b.x, b.z), f).toBeLessThanOrEqual(Math.max(k.x, k.z) + 10);
        expect(Math.min(b.x, b.z), f).toBeLessThanOrEqual(Math.min(k.x, k.z) + 10);
        // The box stopped at the waterline; the hull draws as a launch does
        // (the HQ outboard's leg already reached below that in the kit).
        expect(b.min[1]!, f).toBeGreaterThanOrEqual(Math.min(-300, k.min[1]! - 10));
        expect(b.max[1]!, f).toBeLessThanOrEqual(k.max[1]! + 10);
      }
    }
  });
});

// `kit-pylon`: the lattice pylon read as scaffolding at range (rings only,
// thin arms). Its braced build stands in the kit's 8 x 8 x 40 m envelope
// (the arms reach past it as the kit's did) at no more triangles.
describe('sceneryAssetDirFor (kit-pylon)', () => {
  const none = new Set<string>();

  it('loads the pylon from its braced build while the flag is on, and only it', () => {
    expect(sceneryAssetDirFor('f40-pylon-lattice', false, none, false, false, false, false, false, false, true)).toBe('backdrop/pylon');
    expect(sceneryAssetDirFor('f40-pylon-lattice', false, none, false, false, false, false, false, false, false)).toBe('scenery/tier-f');
    expect(sceneryAssetDirFor('f41-telegraph-pole', false, none, false, false, false, false, false, false, true)).toBe('scenery/tier-f');
  });

  it('ships every rung, as tall and as wide as the kit, at no more triangles', async () => {
    const { glbTriangleCount, readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/pylon')));
    for (const id of PYLON_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const kit = readFileSync(join(assets, 'scenery/tier-f', f));
        const bytes = readFileSync(join(assets, 'backdrop/pylon', f));
        expect(glbTriangleCount(bytes), f).toBeLessThanOrEqual(glbTriangleCount(kit));
        const b = readGlbWorldBounds(bytes)!;
        const k = readGlbWorldBounds(kit)!;
        expect(Math.max(b.x, b.z), f).toBeLessThanOrEqual(Math.max(k.x, k.z) + 10);
        expect(b.max[1]!, f).toBeLessThanOrEqual(k.max[1]! + 10);
        expect(b.max[1]!, f).toBeGreaterThan(k.max[1]! * 0.95);
        // The tilted square legs' corners dip a few cm into the ground (mm).
        expect(b.min[1]!, f).toBeGreaterThanOrEqual(Math.min(-100, k.min[1]! - 10));
      }
    }
  });
});

// `kit-moored-hulls`: the moored dinghy and cabin cruiser were boxes with
// rounded corners, crates in the margin. Their hull builds stand in the kit's
// footprint and no taller, draw at most 0.4 m below the waterline, as a hull
// does, and cost no more triangles than the boxes.
describe('sceneryAssetDirFor (kit-moored-hulls)', () => {
  const none = new Set<string>();

  it('loads the moored boats from their hull builds while the flag is on, and only them', () => {
    for (const id of ['f31-moored-dinghy', 'f32-moored-cruiser']) {
      expect(sceneryAssetDirFor(id, false, none, false, false, false, false, false, false, false, true)).toBe('backdrop/moored');
      expect(sceneryAssetDirFor(id, false, none, false, false, false, false, false, false, false, false)).toBe('scenery/tier-f');
    }
    expect(sceneryAssetDirFor('f43-mooring-bollard', false, none, false, false, false, false, false, false, false, true)).toBe('scenery/tier-f');
  });

  it('ships every rung in the kit\'s footprint, at no more triangles than the kit', async () => {
    const { glbTriangleCount, readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/moored')));
    expect([...MOORED_HULL_IDS].sort()).toEqual(['f31-moored-dinghy', 'f32-moored-cruiser']);
    for (const id of MOORED_HULL_IDS) {
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const kit = readFileSync(join(assets, 'scenery/tier-f', f));
        const bytes = readFileSync(join(assets, 'backdrop/moored', f));
        expect(glbTriangleCount(bytes), f).toBeLessThanOrEqual(glbTriangleCount(kit));
        const b = readGlbWorldBounds(bytes)!;
        const k = readGlbWorldBounds(kit)!;
        expect(Math.max(b.x, b.z), f).toBeLessThanOrEqual(Math.max(k.x, k.z) + 10);
        expect(Math.min(b.x, b.z), f).toBeLessThanOrEqual(Math.min(k.x, k.z) + 60);
        expect(b.min[1]!, f).toBeGreaterThanOrEqual(-400);
        expect(b.max[1]!, f).toBeLessThanOrEqual(k.max[1]! + 10);
      }
    }
  });
});

// `kit-bank-plants`: the fern clump was eight straight slabs in an X, the
// bramble a smooth ellipsoid half sunk, and the hedgerow a smooth filleted box. Their builds ship every rung the kit has,
// no larger on disk than the kit's, within each model's authored size (the
// fern 0.9 m across; the hedge a 6 m tile, so tiles still meet), under a
// small triangle budget (the fern's fronds cost more than eight slabs did)
// and 16 KB a file (the kit's own were 55 and 23 KB before its primitives
// were joined).
describe('sceneryAssetDirFor (kit-bank-plants)', () => {
  const none = new Set<string>();

  it('loads the fern and hedgerow from their builds while the flag is on, and only them', () => {
    for (const id of ['f21-boulder-cluster', 'f25-bramble-scrub', 'f26-fern-clump', 'f27-lily-pad-raft', 'f35-hedgerow-section']) {
      expect(sceneryAssetDirFor(id, false, none, false, false, false, false, false, false, false, false, true)).toBe('backdrop/plants');
      expect(sceneryAssetDirFor(id, false, none, false, false, false, false, false, false, false, false, false)).toBe('scenery/tier-f');
    }
    expect(sceneryAssetDirFor('f19-flower-meadow-patch', false, none, false, false, false, false, false, false, false, false, true)).toBe('scenery/tier-f');
  });

  it('ships every rung, in its authored size, under budget and small on disk', async () => {
    const { glbTriangleCount, readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    const built = new Set(readdirSync(join(assets, 'backdrop/plants')));
    // sink: how far below the ground a model may reach. Stones are set into
    // it (the kit's boulders went 40 mm down); plants stand on it.
    const limits: Record<string, { across: number; tall: number; triangles: number; sink?: number }> = {
      'f21-boulder-cluster': { across: 2000, tall: 900, triangles: 600, sink: 80 },
      'f25-bramble-scrub': { across: 2300, tall: 1400, triangles: 1200 },
      'f26-fern-clump': { across: 1000, tall: 700, triangles: 500 },
      'f27-lily-pad-raft': { across: 3000, tall: 100, triangles: 1700 },
      'f35-hedgerow-section': { across: 6000, tall: 1900, triangles: 1000 },
    };
    expect([...BANK_PLANT_IDS].sort()).toEqual(Object.keys(limits));
    for (const id of BANK_PLANT_IDS) {
      const limit = limits[id]!;
      const rungs = readdirSync(join(assets, 'scenery/tier-f')).filter((f) => f.startsWith(`${id}.`));
      expect(rungs.length).toBeGreaterThan(0);
      expect(rungs.filter((f) => !built.has(f))).toEqual([]);
      for (const f of rungs) {
        const bytes = readFileSync(join(assets, 'backdrop/plants', f));
        expect(bytes.byteLength, f).toBeLessThanOrEqual(16 * 1024);
        expect(glbTriangleCount(bytes), f).toBeLessThanOrEqual(limit.triangles);
        const b = readGlbWorldBounds(bytes)!;
        expect(Math.max(b.x, b.z), f).toBeLessThanOrEqual(limit.across + 10);
        expect(b.max[1]!, f).toBeLessThanOrEqual(limit.tall);
        expect(b.min[1]!, f).toBeGreaterThanOrEqual(-(limit.sink ?? 10));
      }
    }
  });
});

// `osm-terraces`: a row of a kit building is served from its own folder, as
// long as the kit building times the row, as deep and as tall.
describe('sceneryAssetDirFor (osm-terraces)', () => {
  it('serves a terrace from buildings/terraces and its kit building as before', () => {
    expect(sceneryAssetDirFor('d-osm-house-small-x2', false, new Set(), true)).toBe('buildings/terraces');
    expect(sceneryAssetDirFor('d-osm-house-small', false, new Set(), true)).toBe('buildings/facades');
  });

  it('ships the near and HQ rungs of every terrace, the kit building n times along x', async () => {
    const { readGlbWorldBounds } = await import('../../../utils/glbBounds');
    const { TERRACE_KIT_IDS, terraceId } = await import('../../../scenery/osmTerraces');
    const assets = join(dirname(fileURLToPath(import.meta.url)), '../../../../../public/assets');
    for (const kit of TERRACE_KIT_IDS) {
      for (const [n, rows] of [[2, 1], [3, 1], [1, 2], [2, 2], [3, 2]] as const) {
        for (const rung of ['glb', 'lod0_hq.glb']) {
          const one = readGlbWorldBounds(readFileSync(join(assets, 'buildings/facades', `${kit}.${rung}`)))!;
          const f = `${terraceId(kit, n, rows)}.${rung}`;
          const b = readGlbWorldBounds(readFileSync(join(assets, 'buildings/terraces', f)))!;
          expect(b.y, f).toBeCloseTo(one.y, -2);
          // Two rows: deeper, but less than twice (the porches, panes and
          // balconies at the shared wall are inside the other row).
          if (rows === 1) expect(Math.abs(b.z - one.z), f).toBeLessThanOrEqual(10);
          else {
            expect(b.z, f).toBeGreaterThan(one.z * 1.5);
            expect(b.z, f).toBeLessThanOrEqual(one.z * 2 + 10);
          }
          // Panes stand proud of the end walls; the row's length is n houses.
          expect(Math.abs(b.x - (one.x + (n - 1) * (one.x - 2 * 220))), f).toBeLessThanOrEqual(500);
        }
      }
    }
  });
});

// `far-cards` — past 400 m a card tree turned into the CAD `.far` lollipop
// (course 277, cat1). The card build carries a far rung of its own.
describe('farRungSuffix (far-cards)', () => {
  it('reads the card far rung for a card tree on the flag, and the CAD one otherwise', () => {
    expect(farRungSuffix('flora/tree-cards', true)).toBe('.far-cards');
    expect(farRungSuffix('flora/tree-cards', false)).toBe('.far');
    expect(farRungSuffix('scenery/tier-e', true)).toBe('.far');
  });

  it('every card tree with a far rung has its card far rung on disk', async () => {
    const { existsSync, readdirSync } = await import('node:fs');
    const dir = 'public/assets/flora/tree-cards';
    const fars = readdirSync(dir).filter((f) => f.endsWith('.far.glb'));
    expect(fars.length).toBeGreaterThan(20);
    for (const f of fars) expect(existsSync(`${dir}/${f.replace('.far.glb', '.far-cards.glb')}`), f).toBe(true);
  });
});


describe('ownFarSuffix (treeline-ridge)', () => {
  it('gives the treeline strip its ridge with the flag on, in every folder it ships in', () => {
    expect(ownFarSuffix('f45-treeline-strip', 'backdrop/treeline-cards', true)).toBe('.far-ridge');
    expect(ownFarSuffix('f45-treeline-strip', 'backdrop/treeline-cards', false)).toBe('.far');
    // The plain kit strip keeps its crowns: the kit folder's rungs are the manifest's.
    expect(ownFarSuffix('f45-treeline-strip', 'scenery/tier-f', true)).toBe('.far');
    expect(ownFarSuffix('d-osm-house-small', 'scenery/tier-d-osm', true)).toBe('.far');
    for (const dir of ['backdrop/treeline', 'backdrop/treeline-cards']) {
      expect(existsSync(`public/assets/${dir}/f45-treeline-strip.far-ridge.glb`), dir).toBe(true);
    }
  });
});
