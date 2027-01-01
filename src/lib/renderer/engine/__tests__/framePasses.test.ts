// The frame's pass order, and `water-reflections`: the opaque kit draws
// before the water's SSR capture, its translucent draws after the water.
import { describe, expect, it } from 'vitest';
import { framePasses, type FramePassSet } from '../framePasses';
import type { Pass } from '../frameGraph';

const pass = (name: string): Pass => ({ name, encode: () => undefined, dispose: () => undefined });

const set = (over: Partial<FramePassSet> = {}): FramePassSet => ({
  shadowStage: pass('shadow'),
  skyPass: pass('sky'),
  cloudsPass: pass('clouds'),
  bankPass: pass('bank'),
  sceneryPass: pass('scenery'),
  waterSsrCapture: pass('ssr'),
  waterPass: pass('water'),
  waterDebugPass: null,
  boatPass: pass('boat'),
  sceneryMeshPass: { ...pass('sceneryMesh'), translucentPass: pass('sceneryMesh-translucent') },
  rainPass: pass('rain'),
  wakePass: null,
  oarSplashPass: pass('splash'),
  puddlePass: null,
  msaaResolvePass: pass('resolve'),
  postFx: pass('postFx'),
  upscalePass: null,
  ...over,
});

const names = (passes: readonly Pass[]): string[] => passes.map((p) => p.name);

describe('framePasses', () => {
  it('upscales the finished frame to the screen last (upscale-sharp)', () => {
    const list = names(framePasses(set({ upscalePass: pass('upscale') }), false));
    expect(list.at(-1)).toBe('upscale');
    expect(list.at(-2)).toBe('postFx');
  });

  it('keeps the established order without the flag, skipping the passes a tier lacks', () => {
    expect(names(framePasses(set(), false))).toEqual([
      'shadow', 'sky', 'clouds', 'bank', 'scenery', 'ssr', 'water', 'boat', 'sceneryMesh', 'rain', 'splash', 'resolve', 'postFx',
    ]);
  });

  it('draws the opaque kit before the SSR capture and its translucent draws after the water', () => {
    expect(names(framePasses(set(), true))).toEqual([
      'shadow', 'sky', 'clouds', 'bank', 'scenery', 'sceneryMesh', 'ssr', 'water', 'boat', 'sceneryMesh-translucent', 'rain', 'splash', 'resolve', 'postFx',
    ]);
  });

  it('runs dev\'s water-motion passes (#1602 ripples, #1601 shore field, #1600 panorama) after the SSR capture and right before the water, in either order', () => {
    const motion = [pass('ripple'), pass('shoreField'), pass('panorama')];
    for (const reflect of [false, true]) {
      const list = names(framePasses(set({ waterMotionPasses: motion }), reflect));
      const at = list.indexOf('water');
      expect(list.slice(at - 4, at)).toEqual(['ssr', 'ripple', 'shoreField', 'panorama']);
    }
  });

  it('has nothing to reflect into without an SSR capture, so keeps the order', () => {
    expect(names(framePasses(set({ waterSsrCapture: null }), true))).toEqual(
      names(framePasses(set({ waterSsrCapture: null }), false)),
    );
  });

  it('draws every pass exactly once in either order', () => {
    for (const reflect of [false, true]) {
      const list = names(framePasses(set({ waterDebugPass: pass('debug'), wakePass: pass('wake'), puddlePass: pass('puddle') }), reflect));
      expect(new Set(list).size).toBe(list.length);
      expect(list.at(-1)).toBe('postFx');
      expect(list[0]).toBe('shadow');
    }
  });
});

// `ground-late` — the land plane after every opaque draw but before the
// translucent ones, which blend over it. The sprite strips stand on it and
// blend their fade, so they follow it (dev's lean order, #1649).
describe('framePasses (ground-late)', () => {
  it('draws the ground pass right after the boat, then the sprites, in either order', () => {
    expect(names(framePasses(set({ groundPass: pass('ground') }), false))).toEqual([
      'shadow', 'sky', 'clouds', 'bank', 'ssr', 'water', 'boat', 'ground', 'scenery', 'sceneryMesh', 'rain', 'splash', 'resolve', 'postFx',
    ]);
    expect(names(framePasses(set({ groundPass: pass('ground') }), true))).toEqual([
      'shadow', 'sky', 'clouds', 'bank', 'sceneryMesh', 'ssr', 'water', 'boat', 'ground', 'scenery', 'sceneryMesh-translucent', 'rain', 'splash', 'resolve', 'postFx',
    ]);
  });
});

