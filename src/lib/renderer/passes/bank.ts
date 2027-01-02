/// <reference types="@webgpu/types" />

import { GROUND_DETAIL_GAIN, GROUND_DETAIL_TILE_M, GROUND_DETAIL_TURN } from '../../scenery/groundDetail';
import { loadGroundDetail as loadGroundDetailTexture, loadRockPhoto as loadRockPhotoTexture } from '../engine/groundDetailLoader';
import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import { basinsForCurve } from '../plan/basinFootprint';
import type { FrameContext, Pass } from '../engine/frameGraph';
import type { RouteCurve } from '../math/curve';
import {
  HORIZON_BLEND,
  HORIZON_HAZE_WGSL,
  SKY_COLOUR_WGSL,
  AERIAL_FOG_WGSL,
  SAMPLE_SHADOW_WGSL,
  GROUND_SHADOW_STRENGTH,
  SHADOW_UNIFORMS_WGSL,
} from '../engine/shaderSnippets';
import { buildGroundPlane } from '../plan/groundPlane';
import { BANK_LIP_METRES, buildBankStrips, indexUpload } from '../plan/bankStrip';
import type { LakeOutline, WaterFootprint } from '../plan/waterFootprint';
import { buildLakeShore } from '../plan/lakeShore';
import { HIGHLAND_WGSL } from '../plan/highland';
import type { TerrainMesh } from '../plan/terrainMesh';
import { createBankTerrain, type BankTerrain, type TerrainGeometry } from './bankTerrain';
import { groundPatchWgsl, streetSurfaceWgsl, packGroundPatches, type GroundPaint } from '../plan/groundPatchGrid';
import type { GroundPatch } from '../../scenery/groundPatches';
import type { StreetStyle } from '../../scenery/streetStyles';
import type { WaterEdges } from '../plan/waterStrip';
import { paintBiomeDensityR8 } from '../../scenery/biomeDensity';
import { BANK_ATLAS_SIZE, paintBankAtlas } from '../../scenery/bankAtlas';
import type { LandCoverMask } from '../../scenery/landCoverMask';
import type { SceneryProfile } from '../../types/index';
import { ROCK_SURFACE_WGSL } from '../../scenery/rockSurface';
import bankWgsl from './bank.wgsl?raw';
import { SEASONAL_GROUND_WGSL } from '../../scenery/vegetationPalette';

/** #1185 FR7 — the ground's shadow-strength cap, as a WGSL constant. */
const GROUND_SHADOW_WGSL = `const GROUND_SHADOW_STRENGTH: f32 = ${GROUND_SHADOW_STRENGTH.toFixed(3)};\n`;
import { BANK_BIOME_WEIGHTS, bankBiomeWgsl, writeBiomeWeights } from '../plan/bankBiome';
import { renderPipelineAsync } from '../engine/pipelineAsync';
import { sceneMultisample } from '../engine/msaa';
import type { ShoreBiome } from '../../scenery/biomeMap';
import { SHORE_WEIGHTS, bankShoreWgsl } from '../plan/bankShore';
import { grassHueWgsl } from '../../scenery/grassHue';

export interface ShadowResources {
  uniforms: GPUBuffer;
  atlasView: GPUTextureView;
  cmpSampler: GPUSampler;
}

/** The biome whose density tile drives the bank's grass modulation (#496). */
export interface BankGrassConfig {
  profile: SceneryProfile;
  /** 0 disables the chunk at the shader level; 1 is the pre-#542 scene's full strength. */
  strength: number;
  /** Plan-view metres covered by one wrap of the tile. The pre-#542 bank used 32. */
  tileMetres?: number;
  /** Density tile edge in texels; 256 matches `createBiomeDensityTile`'s default. */
  tileSize?: number;
}

/** The WGSL constants the `bank-detail` and `bank-fringe` flags compile to in `bank.wgsl`. */
export const bankFeatureWgsl = (graphics: GraphicsFeatureFlags | undefined): string =>
  `const BANK_DETAIL: bool = ${graphics?.['bank-detail'] === true};\n` +
  `const BANK_FRINGE: bool = ${graphics?.['bank-fringe'] === true};\n` +
  `const GROUND_PHOTO: bool = ${graphics?.['ground-photo'] === true};\n` +
  `const GROUND_CLIMATE: bool = ${graphics?.['ground-climate'] === true};\n` +
  `const MEADOW_FLOWERS: bool = ${graphics?.['meadow-flowers'] === true};\n` +
  `const GROUND_TILE_FINE_M: f32 = ${GROUND_DETAIL_TILE_M[0]};\n` +
  `const GROUND_TILE_COARSE_M: f32 = ${GROUND_DETAIL_TILE_M[1]};\n` +
  `const GROUND_TURN: f32 = ${GROUND_DETAIL_TURN};\n` +
  `const GROUND_GAIN: f32 = ${GROUND_DETAIL_GAIN};\n`;

export interface BankPassOptions {
  device: GPUDevice;
  /** Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off. */
  graphics?: GraphicsFeatureFlags | undefined;
  /** `ground-photo` — loads the detail map; default `loadGroundDetail` (a test seam). */
  loadGroundDetail?: ((device: GPUDevice) => Promise<GPUTexture | null>) | undefined;
  /** `terrain-cliffs` — loads the rock's photo; default `loadRockPhoto` (a test seam). */
  loadRockPhoto?: ((device: GPUDevice) => Promise<GPUTexture | null>) | undefined;
  format: GPUTextureFormat;
  frameUniforms: GPUBuffer;
  /** #730 VP-12 — the conditions lighting block (`packFrameLighting`). */
  lightingUniforms: GPUBuffer;
  shadow: ShadowResources;
  /** Route curve the bank follows. Null → straight-line fallback. */
  curve?: RouteCurve | null;
  /** Same per-progress shore widths the water pass uses. */
  edgesForProgress?: (progress: number) => WaterEdges;
  /** Biome-density grass modulation. Omitted → chunk off (strength 0, fallback tile). */
  grass?: BankGrassConfig;
  /** #755 FR4 — land on this side only (a coastal course). Omitted → both. */
  landSide?: 'left' | 'right' | undefined;
  /** #742 — the water the bank gives way to (default: the route's own ribbon). */
  footprint?: WaterFootprint | null;
  /**
   * #725 FR5 — each bank's scenery profile along the route, for its ground
   * cover. Omitted → the 'fallback' look (a patchwork of fields) everywhere.
   */
  profileForProgress?: ((progress: number, side: 'left' | 'right') => SceneryProfile) | undefined;
  /** #725 FR10 — the shoreline biome at a progress on a side; grass when omitted. */
  shoreForProgress?: ((progress: number, side: 'left' | 'right') => ShoreBiome) | undefined;
  /** `house-grounds`, `mapped-ways`, `field-trails` — what is laid and worn on the ground; none when omitted. */
  groundPatches?: readonly GroundPatch[] | undefined;
  /** How the patches are painted: `plain`, one colour a surface, below high. */
  groundPaint?: GroundPaint | undefined;
  /** `regional-streets` — the region's surface colours and road lines; the plain ones when omitted. */
  streetStyle?: StreetStyle | undefined;
  /**
   * #745 FR1 — the route's land relief (scene units above the flat bank) at a
   * progress. The strips climb to it; the ground plane sits at it at the boat.
   * Omitted → flat.
   */
  reliefForProgress?: ((progress: number) => number) | undefined;
  /**
   * #745 FR2 — drawn lakes, for a shore band round each (`plan/lakeShore.ts`).
   * Omitted or empty → none.
   */
  lakes?: ReadonlyArray<LakeOutline> | undefined;
  /** #745 FR2 — water the lake shore must leave open: the route's ribbon and the lakes themselves. */
  lakeShoreOnWater?: ((x: number, z: number) => boolean) | undefined;
  /**
   * #764 FR1/FR2 — the map's land cover as a class mask; the ground takes its
   * class wherever it is known. Omitted → the biome bands alone (FR9).
   */
  landCover?: LandCoverMask | null | undefined;
  /** #1185 FR6 — the season index (`seasonIndex`) the ground is tinted for; summer when absent. */
  season?: number;
  /** `ground-climate` — the route's summer dryness (0 lush .. 1 straw), `groundDrynessFor`; 0 when absent. */
  dryness?: number;
  /**
   * Draw the land beyond the strips from its own pass, {@link BankPass.groundPass},
   * after the water and only where nothing nearer was drawn. Drawn first, as
   * it is otherwise, it shades the whole lower half of the frame with this
   * pass's full fragment and the water then covers nearly all of it.
   */
  groundLast?: boolean;
  /**
   * `terrain-heightmap` — the land beyond the strips as a mesh, drawn instead
   * of the ground plane; the strips' outer edge takes its height.
   */
  terrain?: TerrainMesh | null | undefined;
}

export interface BankPass extends Pass {
  /**
   * #725 FR5 — the ground plane beyond the strips takes the biome mix at the
   * boat (both banks, blended over ±{@link GROUND_BIOME_BLEND_METRES}), so it
   * changes with the bands as the boat rows through them, and sits at the
   * land relief there (#745 FR1). Call per frame;
   * writes the uniform only when the mix changes.
   */
  setBoatProgress(progress: number): void;
  /** The far ground on its own, to run after the water; null when this pass draws it first. */
  readonly groundPass: Pass | null;
  /** `terrain-heightmap` — the mesh, for the water's horizon panorama; null without terrain. */
  readonly terrain: (TerrainGeometry & Pick<BankTerrain, 'drawn'>) | null;
}

/** Metres of route either side of the boat the ground plane's biome mix averages over. */
export const GROUND_BIOME_BLEND_METRES = 150;
/** Byte offset of `groundBiome` in the bank's `Grass` uniform. */
export const GROUND_BIOME_OFFSET = 32;
/** Byte offset of `treelineY` in the `Grass` uniform. */
export const TREELINE_OFFSET = 56;
/** Byte offset of the land-cover mask block (#764) in the `Grass` uniform. */
export const LAND_COVER_MASK_OFFSET = 64;
const GRASS_UNIFORM_BYTES = 96;

/** #764 — the mask block: origin x/z, texel metres, on, width, height, pad. */
export const packLandCoverUniform = (mask: LandCoverMask | null | undefined): Float32Array =>
  mask
    ? new Float32Array([mask.originX, mask.originZ, mask.texelM, 1, mask.width, mask.height, 0, 0])
    : new Float32Array([0, 0, 1, 0, 1, 1, 0, 0]);

const srgbToLinear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};

/**
 * Mean colour of the grass (left) half of the bank atlas, in linear space,
 * which is what the `-srgb` texture format hands the shader.
 */
export const meanLinearGrass = (pixels: Uint8Array): [number, number, number] => {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < BANK_ATLAS_SIZE; y++) {
    for (let x = 0; x < BANK_ATLAS_SIZE / 2; x++) {
      const i = (y * BANK_ATLAS_SIZE + x) * 4;
      r += srgbToLinear(pixels[i]!); g += srgbToLinear(pixels[i + 1]!); b += srgbToLinear(pixels[i + 2]!);
      n++;
    }
  }
  return [r / n, g / n, b / n];
};

export const createBankPass = async ({
  device,
  format,
  frameUniforms,
  lightingUniforms,
  shadow,
  curve = null,
  edgesForProgress,
  grass,
  footprint,
  landSide,
  profileForProgress,
  shoreForProgress,
  groundPatches,
  groundPaint,
  streetStyle,
  reliefForProgress,
  lakes,
  lakeShoreOnWater,
  landCover,
  season = 1,
  dryness = 0,
  groundLast: planeLast = false,
  terrain,
  graphics,
  loadGroundDetail = loadGroundDetailTexture,
  loadRockPhoto = loadRockPhotoTexture,
}: BankPassOptions): Promise<BankPass> => {
  // The mesh reaches past the haze: with it there is no plane to draw, early or late.
  const groundLast = planeLast && !terrain;
  const patchGrid = packGroundPatches(groundPatches ?? []);
  // #725 FR6 — the shared aerial fog, in the sky's horizon colour.
  const code = bankFeatureWgsl(graphics) + SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + GROUND_SHADOW_WGSL + SEASONAL_GROUND_WGSL + HORIZON_HAZE_WGSL + SKY_COLOUR_WGSL + AERIAL_FOG_WGSL
    + bankBiomeWgsl() + bankShoreWgsl(graphics?.['shore-wet'] === true) + grassHueWgsl(graphics?.['grass-hue'] === true) + streetSurfaceWgsl(streetStyle) + groundPatchWgsl(patchGrid !== null, groundPaint) + HIGHLAND_WGSL + ROCK_SURFACE_WGSL + bankWgsl;
  const module = device.createShaderModule({ label: 'bank', code });
  const pipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'bank',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vs_main',
      buffers: [
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
        },
        {
          // #591-fu P0b: 2 floats per vertex, (sign, shoreDist). The sign
          // kept its old ±1 meaning (left vs right strip); shoreDist is
          // metres from the water edge for the triplanar grass/earth mix.
          arrayStride: 8,
          attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }],
        },
        {
          // #725 FR5: biome weights (fields, scrub, green, marsh) + woodland.
          arrayStride: BANK_BIOME_WEIGHTS * 4,
          attributes: [
            { shaderLocation: 2, offset: 0, format: 'float32x4' },
            { shaderLocation: 3, offset: 16, format: 'float32' },
          ],
        },
        {
          // #725 FR10: shoreline weights (sand, reed, gravel, rock).
          arrayStride: SHORE_WEIGHTS * 4,
          attributes: [{ shaderLocation: 4, offset: 0, format: 'float32x4' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format, blend: HORIZON_BLEND }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: {
      depthWriteEnabled: true,
      depthCompare: 'less',
      format: 'depth32float',
    },
  });
  // The land beyond the strips (`plan/groundPlane.ts`). Same shader module
  // and the same three bind groups, so its colour matches the strips where
  // they meet. No depth write and no depth test: it is drawn first, straight
  // over the sky, and everything else draws over it. That rules out
  // z-fighting with the water 0.1 m below it at any distance.
  const groundPipeline = await renderPipelineAsync(device, {
    multisample: sceneMultisample(device),
    label: 'bank-ground',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'vs_ground',
      buffers: [
        {
          arrayStride: 12,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
        },
      ],
    },
    fragment: { module, entryPoint: 'fs_main', targets: [{ format, blend: HORIZON_BLEND }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: {
      depthWriteEnabled: false,
      // Last, it is drawn at the far plane (`groundPass`): only where the depth is still clear.
      depthCompare: groundLast ? 'less-equal' : 'always',
      format: 'depth32float',
    },
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
    ],
  });
  const shadowBindGroup = device.createBindGroup({
    label: 'bank-shadow',
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ],
  });

  // Grass density chunk resources (#496 Phase 2). The texture + sampler are
  // mounted even when `strength === 0` so the pipeline+bind-group graph
  // stays identical regardless of tier: a toggle only needs to rewrite the
  // uniform. The tile is `r8unorm` because the shader reads only `.r`,
  // which is 4× cheaper to upload than RGBA.
  const grassProfile: SceneryProfile = grass?.profile ?? 'fallback';
  const grassStrength = Math.max(0, Math.min(1, grass?.strength ?? 0));
  const grassTileMetres = grass?.tileMetres ?? 32;
  const grassTileSize = grass?.tileSize ?? 256;
  const grassPixels = paintBiomeDensityR8(grassProfile, grassTileSize);
  const grassTexture = device.createTexture({
    label: `bank-grass-tile:${grassProfile}`,
    size: { width: grassTileSize, height: grassTileSize },
    format: 'r8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: grassTexture },
    grassPixels as BufferSource,
    { bytesPerRow: grassTileSize, rowsPerImage: grassTileSize },
    { width: grassTileSize, height: grassTileSize },
  );
  const grassSampler = device.createSampler({
    label: 'bank-grass-sampler',
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const grassUniforms = device.createBuffer({
    label: 'bank-grass-uniforms',
    size: GRASS_UNIFORM_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  // #591-fu P0b: shared grass+earth albedo atlas (left half grass, right
  // half earth). One tile per pass, `rgba8unorm-srgb`. Sampled twice in the
  // fragment and mixed by shore distance.
  // `bank-atlas-soft` — smooth, seamless tiles instead of hard 1.2 m tone blocks.
  const bankAtlasPixels = paintBankAtlas(undefined, graphics?.['bank-atlas-soft'] === true);
  // strength, tileMetres, pad, pad, then the grass half's linear-space mean
  // (the far ground's stand-in for the tile, which has no mips).
  const grassMean = meanLinearGrass(bankAtlasPixels);
  device.queue.writeBuffer(
    grassUniforms,
    0,
    new Float32Array([grassStrength, grassTileMetres, season, dryness, grassMean[0], grassMean[1], grassMean[2], 0]),
  );
  if (terrain) device.queue.writeBuffer(grassUniforms, TREELINE_OFFSET, new Float32Array([terrain.treelineY]));
  const bankAtlasTexture = device.createTexture({
    label: 'bank-atlas',
    size: { width: BANK_ATLAS_SIZE, height: BANK_ATLAS_SIZE },
    format: 'rgba8unorm-srgb',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: bankAtlasTexture },
    bankAtlasPixels as BufferSource,
    { bytesPerRow: BANK_ATLAS_SIZE * 4, rowsPerImage: BANK_ATLAS_SIZE },
    { width: BANK_ATLAS_SIZE, height: BANK_ATLAS_SIZE },
  );
  const bankAtlasSampler = device.createSampler({
    label: 'bank-atlas-sampler',
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  // #764 FR1 — the land-cover mask, or a 1x1 'unknown' stand-in with the
  // uniform's `maskOn` at 0, so the shader keeps one binding layout.
  const maskWidth = landCover?.width ?? 1;
  const maskHeight = landCover?.height ?? 1;
  const landCoverTexture = device.createTexture({
    label: 'bank-land-cover',
    size: { width: maskWidth, height: maskHeight },
    format: 'r8uint',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture: landCoverTexture },
    (landCover?.data ?? new Uint8Array(1)) as BufferSource,
    { bytesPerRow: maskWidth, rowsPerImage: maskHeight },
    { width: maskWidth, height: maskHeight },
  );
  device.queue.writeBuffer(grassUniforms, LAND_COVER_MASK_OFFSET, packLandCoverUniform(landCover) as BufferSource);

  // `ground-photo` — the photo grain map, mipmapped and repeating. Until it
  // loads (and always with the flag off) the bank atlas stands in: the
  // shader's `GROUND_PHOTO` branch never reads it then.
  const groundDetailSampler = device.createSampler({
    label: 'bank-ground-detail-sampler',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    maxAnisotropy: 4,
  });
  const grassEntries = (detail: GPUTextureView, rock: GPUTextureView = rockPhotoView): GPUBindGroupEntry[] => [
    { binding: 0, resource: { buffer: grassUniforms } },
    { binding: 1, resource: grassTexture.createView() },
    { binding: 2, resource: grassSampler },
    { binding: 3, resource: bankAtlasTexture.createView() },
    { binding: 4, resource: bankAtlasSampler },
    { binding: 5, resource: landCoverTexture.createView() },
    { binding: 6, resource: detail },
    { binding: 7, resource: groundDetailSampler },
    { binding: 8, resource: rock },
  ];
  const standIn = bankAtlasTexture.createView();
  let rockPhotoView = standIn;
  let grassBindGroup = device.createBindGroup({
    label: 'bank-grass',
    layout: pipeline.getBindGroupLayout(2),
    entries: grassEntries(standIn),
  });

  const ground = buildGroundPlane();
  const groundPositionBuffer = device.createBuffer({
    label: 'bank-ground-pos',
    size: ground.positions.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(groundPositionBuffer, 0, ground.positions as BufferSource);
  const groundIndexBuffer = device.createBuffer({
    label: 'bank-ground-idx',
    // Index buffers are sized in multiples of 4 bytes.
    size: Math.ceil(ground.indices.byteLength / 4) * 4,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(groundIndexBuffer, 0, ground.indices as BufferSource);
  // `layout: 'auto'` gives each pipeline its own layouts, so the ground
  // pipeline needs bind groups made from its own.
  const groundBindGroup = device.createBindGroup({
    layout: groundPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameUniforms } },
      { binding: 1, resource: { buffer: lightingUniforms } },
    ],
  });
  const groundShadowBindGroup = device.createBindGroup({
    label: 'bank-ground-shadow',
    layout: groundPipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: { buffer: shadow.uniforms } },
      { binding: 1, resource: shadow.atlasView },
      { binding: 2, resource: shadow.cmpSampler },
    ],
  });
  let groundGrassBindGroup = device.createBindGroup({
    label: 'bank-ground-grass',
    layout: groundPipeline.getBindGroupLayout(2),
    entries: grassEntries(standIn),
  });
  let groundDetailView = standIn;
  const patchBuffers = patchGrid
    ? [patchGrid.patches, patchGrid.cells].map((data, k) => {
        const buffer = device.createBuffer({ label: k === 0 ? 'bank-ground-patches' : 'bank-ground-cells', size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
      })
    : [];
  const patchGroupFor = (owner: GPURenderPipeline): GPUBindGroup | null =>
    patchBuffers.length > 0
      ? device.createBindGroup({ label: 'bank-ground-patches', layout: owner.getBindGroupLayout(3), entries: patchBuffers.map((buffer, binding) => ({ binding, resource: { buffer } })) })
      : null;
  const terrainDraw = terrain
    ? await createBankTerrain({
      device, module, format, mesh: terrain,
      frameEntries: [
        { binding: 0, resource: { buffer: frameUniforms } },
        { binding: 1, resource: { buffer: lightingUniforms } },
      ],
      shadowEntries: [
        { binding: 0, resource: { buffer: shadow.uniforms } },
        { binding: 1, resource: shadow.atlasView },
        { binding: 2, resource: shadow.cmpSampler },
      ],
      grassEntries: () => grassEntries(groundDetailView),
      patchGroup: patchGroupFor,
    })
    : null;
  let groundDetailTexture: GPUTexture | null = null;
  let detailDisposed = false;
  const rebindGround = (): void => {
    terrainDraw?.rebind();
    grassBindGroup = device.createBindGroup({ label: 'bank-grass', layout: pipeline.getBindGroupLayout(2), entries: grassEntries(groundDetailView) });
    groundGrassBindGroup = device.createBindGroup({ label: 'bank-ground-grass', layout: groundPipeline.getBindGroupLayout(2), entries: grassEntries(groundDetailView) });
  };
  if (graphics?.['ground-photo'] === true) {
    void loadGroundDetail(device).then((texture) => {
      if (!texture) return;
      if (detailDisposed) {
        texture.destroy();
        return;
      }
      groundDetailTexture = texture;
      const view = texture.createView();
      groundDetailView = view;
      rebindGround();
    }, () => undefined);
  }
  if (terrain && graphics?.['terrain-cliffs'] === true) {
    void loadRockPhoto(device).then((texture) => {
      if (!texture || detailDisposed) return;
      rockPhotoView = texture.createView();
      rebindGround();
    }, () => undefined);
  }

  const profileAt = profileForProgress ?? ((): SceneryProfile => 'fallback');
  const geom = buildBankStrips({
    curve, edgesForProgress, footprint, landSide, profileForProgress: profileAt, reliefForProgress,
    basins: basinsForCurve(curve ?? null, edgesForProgress ? { edgesForProgress } : {}),
    ...(shoreForProgress ? { shoreForProgress } : {}),
    outerHeightAt: terrain?.heightAt,
    // `bank-lip` — a short face down into the water along the shore, for the water to mirror.
    ...(graphics?.['bank-lip'] === true ? { lipMetres: BANK_LIP_METRES } : {}),
  });
  // #725 FR10 — the shoreline weights; all grass (zeros) without shore data.
  const shoreWeights = geom.shores ?? new Float32Array((geom.positions.length / 3) * SHORE_WEIGHTS);
  const shoreBuffer = device.createBuffer({
    label: 'bank-shore',
    size: Math.max(16, shoreWeights.byteLength),
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(shoreBuffer, 0, shoreWeights as BufferSource);
  const biomes = geom.biomes!;
  const biomeBuffer = device.createBuffer({
    label: 'bank-biome',
    size: biomes.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(biomeBuffer, 0, biomes as BufferSource);

  // #745 FR2 — the shore of each drawn lake, in the bank's own vertex layout.
  // Its ground is the route's biome mix over its whole length.
  const shore = lakes && lakes.length > 0 ? buildLakeShore(lakes, { onWater: lakeShoreOnWater }) : null;
  const shoreBuffers = shore && shore.indices.length > 0
    ? (() => {
      const routeMix = new Float32Array(BANK_BIOME_WEIGHTS);
      const sample = new Float32Array(BANK_BIOME_WEIGHTS);
      const SAMPLES = 16;
      for (let k = 0; k < SAMPLES; k++) {
        for (const side of ['left', 'right'] as const) {
          writeBiomeWeights((t) => profileAt(t, side), (k + 0.5) / SAMPLES, 0, sample);
          for (let w = 0; w < BANK_BIOME_WEIGHTS; w++) routeMix[w]! += sample[w]! / (SAMPLES * 2);
        }
      }
      const verts = shore.positions.length / 3;
      const shoreBiomes = new Float32Array(verts * BANK_BIOME_WEIGHTS);
      for (let v = 0; v < verts; v++) shoreBiomes.set(routeMix, v * BANK_BIOME_WEIGHTS);
      const make = (label: string, data: Float32Array | Uint32Array, usage: number) => {
        const buffer = device.createBuffer({ label, size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(buffer, 0, data as BufferSource);
        return buffer;
      };
      return {
        positions: make('bank-lake-shore-pos', shore.positions, GPUBufferUsage.VERTEX),
        sides: make('bank-lake-shore-side', shore.sides, GPUBufferUsage.VERTEX),
        biomes: make('bank-lake-shore-biome', shoreBiomes, GPUBufferUsage.VERTEX),
        // A lake shore keeps the riverside look (no shoreline data on its rings).
        shoreWeights: make('bank-lake-shore-weights', new Float32Array(Math.max(4, verts * SHORE_WEIGHTS)), GPUBufferUsage.VERTEX),
        indices: make('bank-lake-shore-idx', shore.indices, GPUBufferUsage.INDEX),
        count: shore.indices.length,
      };
    })()
    : null;

  // The ground plane's mix, at the boat: both banks, over a wider stretch
  // than the strips so it turns over gently as the boat enters a band.
  const routeMetres = curve && curve.length >= 2 ? curve.approximateLength(64) : 400;
  const groundWindow = GROUND_BIOME_BLEND_METRES / Math.max(1, routeMetres);
  const leftAt = (t: number) => profileAt(t, 'left');
  const rightAt = (t: number) => profileAt(t, 'right');
  const sideMix = new Float32Array(BANK_BIOME_WEIGHTS * 2);
  // The five biome weights, then the ground plane's lift (`groundLift`).
  const groundMix = new Float32Array(BANK_BIOME_WEIGHTS + 1);
  let groundWritten = false;
  const setBoatProgress = (progress: number): void => {
    const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
    writeBiomeWeights(leftAt, p, groundWindow, sideMix, 0);
    writeBiomeWeights(rightAt, p, groundWindow, sideMix, BANK_BIOME_WEIGHTS);
    let changed = !groundWritten;
    for (let k = 0; k < BANK_BIOME_WEIGHTS; k++) {
      const w = landSide === 'left' ? sideMix[k] : landSide === 'right' ? sideMix[BANK_BIOME_WEIGHTS + k]
        : (sideMix[k]! + sideMix[BANK_BIOME_WEIGHTS + k]!) / 2;
      if (w !== groundMix[k]) changed = true;
      groundMix[k] = w!;
    }
    const lift = reliefForProgress ? reliefForProgress(p) : 0;
    if (lift !== groundMix[BANK_BIOME_WEIGHTS]) changed = true;
    groundMix[BANK_BIOME_WEIGHTS] = lift;
    if (!changed) return;
    groundWritten = true;
    device.queue.writeBuffer(grassUniforms, GROUND_BIOME_OFFSET, groundMix as BufferSource);
  };
  setBoatProgress(0);
  const positionBuffer = device.createBuffer({
    label: 'bank-pos',
    size: geom.positions.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(positionBuffer, 0, geom.positions as BufferSource);
  const sideBuffer = device.createBuffer({
    label: 'bank-side',
    size: geom.sides.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(sideBuffer, 0, geom.sides as BufferSource);
  const indexBuffer = device.createBuffer({
    label: 'bank-idx',
    size: indexUpload(geom.indices).byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, indexUpload(geom.indices) as BufferSource);

  let disposed = false;
  const patchBindGroup = patchGroupFor(pipeline);
  const groundPatchBindGroup = patchGroupFor(groundPipeline);
  const beginPass = (ctx: FrameContext, label: string): GPURenderPassEncoder =>
    ctx.encoder.beginRenderPass({
      label,
      colorAttachments: [
        {
          view: ctx.swapView,
          loadOp: 'load',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: ctx.depthView,
        depthLoadOp: 'load',
        depthStoreOp: 'store',
      },
    });
  const drawGround = (pass: GPURenderPassEncoder): void => {
    pass.setPipeline(groundPipeline);
    pass.setBindGroup(0, groundBindGroup);
    pass.setBindGroup(1, groundShadowBindGroup);
    pass.setBindGroup(2, groundGrassBindGroup);
    if (groundPatchBindGroup) pass.setBindGroup(3, groundPatchBindGroup);
    pass.setVertexBuffer(0, groundPositionBuffer);
    pass.setIndexBuffer(groundIndexBuffer, 'uint16');
    pass.drawIndexed(ground.indices.length);
  };
  const groundPass: Pass | null = groundLast
    ? {
        name: 'bank-ground',
        encode(ctx: FrameContext) {
          if (disposed) return;
          const pass = beginPass(ctx, 'bank-ground');
          // A depth range of [1, 1] puts every fragment exactly on the cleared
          // depth, whatever its distance, so it cannot fight the water 0.1 m below.
          pass.setViewport(0, 0, ctx.width, ctx.height, 1, 1);
          drawGround(pass);
          pass.end();
        },
        // The bank pass owns the buffers.
        dispose() {},
      }
    : null;
  return {
    name: 'bank',
    setBoatProgress,
    groundPass,
    terrain: terrainDraw,
    encode(ctx: FrameContext) {
      if (disposed) return;
      const pass = beginPass(ctx, 'bank');
      if (terrainDraw) terrainDraw.draw(pass, ctx.frame);
      else if (!groundPass) drawGround(pass);

      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.setBindGroup(1, shadowBindGroup);
      pass.setBindGroup(2, grassBindGroup);
      if (patchBindGroup) pass.setBindGroup(3, patchBindGroup);
      pass.setVertexBuffer(0, positionBuffer);
      pass.setVertexBuffer(1, sideBuffer);
      pass.setVertexBuffer(2, biomeBuffer);
      pass.setVertexBuffer(3, shoreBuffer);
      pass.setIndexBuffer(indexBuffer, geom.indexFormat);
      pass.drawIndexed(geom.indices.length);
      if (shoreBuffers) {
        pass.setVertexBuffer(0, shoreBuffers.positions);
        pass.setVertexBuffer(1, shoreBuffers.sides);
        pass.setVertexBuffer(2, shoreBuffers.biomes);
        pass.setVertexBuffer(3, shoreBuffers.shoreWeights);
        pass.setIndexBuffer(shoreBuffers.indices, 'uint32');
        pass.drawIndexed(shoreBuffers.count);
      }
      pass.end();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      positionBuffer.destroy();
      groundPositionBuffer.destroy();
      groundIndexBuffer.destroy();
      sideBuffer.destroy();
      biomeBuffer.destroy();
      for (const buffer of patchBuffers) buffer.destroy();
      if (shoreBuffers) {
        shoreBuffers.positions.destroy();
        shoreBuffers.sides.destroy();
        shoreBuffers.biomes.destroy();
        shoreBuffers.indices.destroy();
      }
      indexBuffer.destroy();
      terrainDraw?.dispose();
      grassTexture.destroy();
      grassUniforms.destroy();
      detailDisposed = true;
      groundDetailTexture?.destroy();
      bankAtlasTexture.destroy();
      landCoverTexture.destroy();
    },
  };
};
