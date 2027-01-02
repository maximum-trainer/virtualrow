import { describe, expect, it } from 'vitest';
import { INDUSTRIAL_CLADDING_WGSL } from '../industrialCladding';
import { TERRACE_UNITS_WGSL } from '../terraceUnits';
import { WINDOW_SURROUNDS_WGSL } from '../windowSurrounds';
import { EAVE_CORNICE_WGSL } from '../eaveCornice';
import { GROUND_SHOPS_WGSL } from '../groundShops';
import { FLAT_ROOFS_WGSL } from '../flatRoofs';
import { WINDOW_CURTAINS_WGSL } from '../windowCurtains';
import { STREET_DOORS_WGSL } from '../streetDoors';
import { CURTAIN_WALL_WGSL } from '../curtainWall';
import { STOREY_BANDS_WGSL } from '../storeyBands';
import { MASONRY_PALETTE_WGSL } from '../masonryPalette';
import { WALL_VARIETY_WGSL } from '../wallVariety';
import { WINDOW_DETAIL_WGSL } from '../windowDetail';

// WGSL reserves words no shader may use as a name. A `let patch` in
// `wall-variety` failed the whole scenery pipeline on the GPU ("'patch' is a
// reserved keyword") while every parse-only test passed, and no ride could
// start. https://www.w3.org/TR/WGSL/#reserved-words
const RESERVED = new Set(
  `NULL Self abstract active alignas alignof as asm asm_fragment async attribute auto await become cast catch class
  co_await co_return co_yield coherent column_major common compile compile_fragment concept const_cast consteval
  constexpr constinit crate debugger decltype delete demote demote_to_helper do dynamic_cast enum explicit export
  extends extern external fallthrough filter final finally friend from fxgroup get goto groupshared highp impl
  implements import inline instanceof interface layout lowp macro macro_rules match mediump meta mod module move mut
  mutable namespace new nil noexcept noinline nointerpolation noperspective null nullptr of operator package
  packoffset partition pass patch pixelfragment precise precision premerge priv protected pub public readonly ref
  regardless register reinterpret_cast require resource restrict self set shared sizeof smooth snorm static
  static_assert static_cast std subroutine super target template this thread_local throw trait try type typedef
  typeid typename typeof union unless unorm unsafe unsized use using varying virtual volatile wgsl where with
  writeonly yield`.split(/\s+/),
);

const declared = (wgsl: string): string[] =>
  [...wgsl.matchAll(/\b(?:let|var|const|fn)\s+([A-Za-z_][A-Za-z0-9_]*)/g), ...wgsl.matchAll(/[(,]\s*([A-Za-z_][A-Za-z0-9_]*)\s*:/g)].map((m) => m[1]!);

describe('building WGSL snippets use no reserved word as a name', () => {
  it.each([
    ['wall-variety', WALL_VARIETY_WGSL],
    ['window-detail', WINDOW_DETAIL_WGSL],
    ['industrial-cladding', INDUSTRIAL_CLADDING_WGSL],
    ['terrace-units', TERRACE_UNITS_WGSL],
    ['window-surrounds', WINDOW_SURROUNDS_WGSL],
    ['eave-cornices', EAVE_CORNICE_WGSL],
    ['ground-shops', GROUND_SHOPS_WGSL],
    ['flat-roofs', FLAT_ROOFS_WGSL],
    ['window-curtains', WINDOW_CURTAINS_WGSL],
    ['street-doors', STREET_DOORS_WGSL],
    ['curtain-wall', CURTAIN_WALL_WGSL],
    ['storey-bands', STOREY_BANDS_WGSL],
    ['masonry-palette', MASONRY_PALETTE_WGSL],
  ])('%s', (_name, wgsl) => {
    const names = declared(wgsl);
    expect(names.length).toBeGreaterThan(5);
    expect(names.filter((n) => RESERVED.has(n))).toEqual([]);
  });
});
