/**
 * Shadow stage (#559 FR5). Encodes every cascade of every shadow-depth
 * pass before any lit pass, into one atlas texture. Pass order of the
 * frame graph becomes `shadowStage → sky → bank → scenery → water`.
 *
 * The scenery depth path reads centres by `instance_index` directly, so
 * it doesn't need the lit scenery pass's compute-cull compact indices
 * (D7-a: the orthographic cascade bounds + viewport scissor drop
 * instances outside the cascade just as effectively for an atlas of the
 * sizes we ship).
 */

/// <reference types="@webgpu/types" />

import type { WaterFootprint } from '../plan/waterFootprint';
import type { FrameContext, Pass } from './frameGraph';
import type { ShadowAtlas } from './shadowAtlas';
import { cascadeViewport } from './shadowAtlas';
import {
  createBankDepthPipeline,
  type BankDepthPipeline,
} from '../passes/bankDepth';
import {
  createSceneryDepthPipeline,
  createSceneryDepthPoolBindGroup,
  type SceneryDepthPipeline,
} from '../passes/sceneryDepth';
// #890 FR3 — the buildings depth path is retired; the kit-mesh depth path
// casts shadows for every building through `sceneryMeshDepth`.
import { createCharactersDepthPipeline, type CharactersDepthPipeline } from '../passes/charactersDepth';
import {
  createSceneryMeshDepthPipeline,
  createSceneryMeshDepthCascadeBindGroup,
  createSceneryMeshDepthMeshBindGroup,
  createSceneryMeshDepthCutoutBindGroup,
  type SceneryMeshDepthPipeline,
} from '../passes/sceneryMeshDepth';
import type { SceneryMeshPass, ShadowCasterKind } from '../passes/sceneryMesh';
import type { BoatPass } from '../passes/boat';
import type { InstancePool } from '../plan/instancePools';
// #890 FR3 — no separate buildings pool; the kit-mesh depth path covers
// every building the shadow stage used to cast.
import type { RouteCurve } from '../math/curve';
import type { WaterEdges } from '../plan/waterStrip';
import type { BoatMeshBuffers } from '../plan/boatMesh';
import type { Mat4 } from '../math/mat4';
import { renderPipelineAsync } from './pipelineAsync';

export interface ShadowFramePayload {
  /**
   * #727 FR2: `refresh: false` keeps the cascade's tile as last drawn (the
   * caller then keeps feeding the lit passes the matrix it was drawn with).
   * Absent means redraw. #1149: with `staticRedraw: false`, `staticAdd`
   * names kit meshes that just got their first instances; only they are
   * drawn into the kept static tile, on top of what it holds.
   */
  cascades: { viewProj: Mat4; refresh?: boolean; staticRedraw?: boolean; staticAdd?: ReadonlySet<string> | null }[];
  cascadeCount: number;
}

export interface ShadowTelemetry {
  cascades: number;
  atlasSize: number;
  drawsPerCascade: number;
  lastSplits: number[];
  draws: number;
  triangles: number;
  /** #737 FR2 — instances drawn into the cascades this frame. */
  instances: number;
  atlasBytes: number;
  /** #727 FR2 — cascades redrawn this frame (the others kept their tile). */
  cascadesDrawn?: number;
  /** #1187 FR3 — cascades whose static casters were drawn this frame (into the cache, or straight into the atlas without one). */
  staticCascadesDrawn?: number;
  /** #1187 FR3 — of `draws`, the static casters' draws (0 on a frame the cache held). */
  staticDraws?: number;
}

export interface ShadowStage extends Pass {
  readonly atlas: ShadowAtlas;
  readonly bank: BankDepthPipeline;
  readonly scenery: SceneryDepthPipeline;
  readonly characters: CharactersDepthPipeline | null;
  readonly sceneryMesh: SceneryMeshDepthPipeline | null;
  readonly payload: ShadowFramePayload;
  readonly telemetry: ShadowTelemetry;
}

export interface ShadowStageOptions {
  device: GPUDevice;
  atlas: ShadowAtlas;
  scenePools: readonly InstancePool[];
  /**
   * #890 FR3 — reserved: buildings no longer have a dedicated pool; their
   * depth comes from the kit-mesh pass (`sceneryMeshDepth`).
   */
  buildingsPool?: null;
  /**
   * Characters depth cast (#570 D7). `null` skips the pass entirely
   * (`basic` / `low` tiers per D7-c). When present the pass pulls the
   * boat mesh + the per-draw `boat` / `ghost` uniform bind groups.
   */
  charactersMesh?: BoatMeshBuffers | null;
  boatPass?: BoatPass | null;
  /**
   * #577 D10a — gate the fleet depth cast. When `false` (basic / low),
   * the stage builds the fleet bind groups but skips the per-member
   * draws each frame; when `true` (medium+), the depth loop iterates
   * `boatPass.fleet` up to `fleetVisibleCount` members. Omitted
   * defaults to `false`.
   */
  castFleetShadows?: boolean;
  telemetry: ShadowTelemetry;
  /**
   * Route curve the bank depth cast follows. Must match the lit bank pass
   * or the shadow and the ground diverge.
   */
  bankCurve?: RouteCurve | null;
  /** Same per-progress shore widths the lit bank pass uses. */
  bankEdgesForProgress?: (progress: number) => WaterEdges;
  /** #742 — the water footprint the lit bank pass gives way to. */
  bankFootprint?: WaterFootprint | null;
  /** #755 FR4 — the same one-sided land the lit bank pass draws. */
  bankLandSide?: 'left' | 'right' | undefined;
  /** #745 FR1 — the route's land relief for the bank caster. */
  bankReliefForProgress?: ((progress: number) => number) | undefined;
  /** `terrain-heightmap` — the land the bank's outer edge joins. */
  bankOuterHeightAt?: ((x: number, z: number) => number | null) | undefined;
  /**
   * #591-fu P1c GLB-kit depth cast. When provided and the tier allows,
   * the shadow stage iterates each active registered mesh with
   * `forEachActiveMesh` and runs a depth-only pass over the same
   * position + index + instance buffers.
   */
  sceneryMeshPass?: SceneryMeshPass | null;
  /**
   * #1187 FR3 — draw the static casters (bank, scenery pools, static kit
   * meshes) into a second, cached atlas only when a cascade's payload says
   * `staticRedraw`, and copy that into the shadow atlas each redrawn frame
   * under the dynamic casters. Off: every caster every redrawn frame.
   */
  staticCache?: boolean;
}

const CASCADE_UNIFORM_BYTES = 64;

/**
 * #727 FR2 — reset one cascade's tile to the far plane. A render pass can
 * only clear the whole atlas, so when some cascades keep last frame's depth
 * the redrawn ones are cleared by a full-screen triangle at depth 1, inside
 * their own viewport and scissor.
 */
const CASCADE_CLEAR_WGSL = `
@vertex
fn vs_main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  var corners = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(corners[index], 1.0, 1.0);
}
`;

/**
 * #1187 FR3 — copy one cascade tile of the static cache into the shadow
 * atlas: a full-screen triangle inside the tile's viewport, writing the
 * cached depth texel for texel. (Depth textures can only be copied whole.)
 */
const STATIC_BLIT_WGSL = `
@group(0) @binding(0) var staticDepth: texture_depth_2d;

@vertex
fn vs_main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  var corners = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(corners[index], 1.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) p: vec4<f32>) -> @builtin(frag_depth) f32 {
  return textureLoad(staticDepth, vec2<i32>(p.xy), 0);
}
`;

const createStaticBlitPipeline = (device: GPUDevice, layout: GPUBindGroupLayout): Promise<GPURenderPipeline> => {
  const module = device.createShaderModule({ label: 'shadowStaticBlit', code: STATIC_BLIT_WGSL });
  return renderPipelineAsync(device, {
    label: 'shadowStaticBlit',
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vs_main' },
    fragment: { module, entryPoint: 'fs_main', targets: [] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'always', format: 'depth32float' },
  });
};

const createCascadeClearPipeline = (device: GPUDevice): Promise<GPURenderPipeline> =>
  renderPipelineAsync(device, {
    label: 'shadowCascadeClear',
    layout: device.createPipelineLayout({ bindGroupLayouts: [] }),
    vertex: {
      module: device.createShaderModule({ label: 'shadowCascadeClear', code: CASCADE_CLEAR_WGSL }),
      entryPoint: 'vs_main',
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { depthWriteEnabled: true, depthCompare: 'always', format: 'depth32float' },
  });

export const createShadowStage = async (
  opts: ShadowStageOptions,
): Promise<ShadowStage> => {
  const { device, atlas, scenePools, charactersMesh, boatPass, telemetry } = opts;
  const castFleetShadows = opts.castFleetShadows === true;
  const staticCache = opts.staticCache === true;
  // #1187 FR3 — the static casters' cache: the atlas's twin, drawn into
  // only when a cascade's static content is stale.
  const staticTexture = staticCache
    ? device.createTexture({
        label: `shadow-static-cache:${atlas.cascades}x${atlas.tileSize}`,
        size: { width: atlas.width, height: atlas.height },
        format: 'depth32float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
    : null;
  const staticView = staticTexture?.createView({ label: 'shadow-static-cache:view' }) ?? null;
  const staticBlitLayout = staticCache
    ? device.createBindGroupLayout({
        label: 'shadowStaticBlit:layout',
        entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } }],
      })
    : null;
  const staticBlitBindGroup = staticBlitLayout && staticView
    ? device.createBindGroup({
        label: 'shadowStaticBlit:bg',
        layout: staticBlitLayout,
        entries: [{ binding: 0, resource: staticView }],
      })
    : null;
  // #803 — the depth pipelines compile in parallel.
  const sceneryMeshPass = opts.sceneryMeshPass ?? null;
  const [bank, scenery, characters, sceneryMesh, cascadeClear, staticBlit] = await Promise.all([
    createBankDepthPipeline(device, {
      curve: opts.bankCurve ?? null,
      edgesForProgress: opts.bankEdgesForProgress,
      footprint: opts.bankFootprint,
      landSide: opts.bankLandSide,
      reliefForProgress: opts.bankReliefForProgress,
      outerHeightAt: opts.bankOuterHeightAt,
    }),
    createSceneryDepthPipeline(device),
    charactersMesh ? createCharactersDepthPipeline(device, charactersMesh) : null,
    sceneryMeshPass ? createSceneryMeshDepthPipeline(device) : null,
    createCascadeClearPipeline(device),
    staticBlitLayout ? createStaticBlitPipeline(device, staticBlitLayout) : null,
  ]);
  // #591-fu P1c (updated for #623 Phase 1): the procedural flora depth
  // pass is retired. Scenery depth comes exclusively from registered
  // GLB meshes, iterated per-cascade via `forEachActiveMesh`.

  const bankCascadeBuffers: GPUBuffer[] = [];
  const bankCascadeBindGroups: GPUBindGroup[] = [];
  const sceneryCascadeBuffers: GPUBuffer[] = [];
  const sceneryCascadeBindGroups: GPUBindGroup[] = [];
  const charactersCascadeBuffers: GPUBuffer[] = [];
  const charactersCascadeBindGroups: GPUBindGroup[] = [];
  // #591-fu P1c: cascade uniforms for the GLB depth path (the procedural
  // flora depth path is retired in #623 Phase 1).
  const sceneryMeshCascadeBuffers: GPUBuffer[] = [];
  const sceneryMeshCascadeBindGroups: GPUBindGroup[] = [];
  for (let i = 0; i < atlas.cascades; i++) {
    const bankBuf = device.createBuffer({
      label: `bankDepth-cascade:${i}`,
      size: CASCADE_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    bankCascadeBuffers.push(bankBuf);
    bankCascadeBindGroups.push(
      device.createBindGroup({
        label: `bankDepth-cascade:${i}:bg`,
        layout: bank.cascadeLayout,
        entries: [{ binding: 0, resource: { buffer: bankBuf } }],
      }),
    );
    const sceneBuf = device.createBuffer({
      label: `sceneryDepth-cascade:${i}`,
      size: CASCADE_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    sceneryCascadeBuffers.push(sceneBuf);
    sceneryCascadeBindGroups.push(
      device.createBindGroup({
        label: `sceneryDepth-cascade:${i}:bg`,
        layout: scenery.cascadeLayout,
        entries: [{ binding: 0, resource: { buffer: sceneBuf } }],
      }),
    );
    if (characters) {
      const charBuf = device.createBuffer({
        label: `charactersDepth-cascade:${i}`,
        size: CASCADE_UNIFORM_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      charactersCascadeBuffers.push(charBuf);
      charactersCascadeBindGroups.push(
        device.createBindGroup({
          label: `charactersDepth-cascade:${i}:bg`,
          layout: characters.cascadeLayout,
          entries: [{ binding: 0, resource: { buffer: charBuf } }],
        }),
      );
    }
    if (sceneryMesh) {
      const buf = device.createBuffer({
        label: `sceneryMeshDepth-cascade:${i}`,
        size: CASCADE_UNIFORM_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      sceneryMeshCascadeBuffers.push(buf);
      sceneryMeshCascadeBindGroups.push(
        createSceneryMeshDepthCascadeBindGroup(
          device,
          sceneryMesh.cascadeLayout,
          buf,
          `sceneryMeshDepth-cascade:${i}:bg`,
        ),
      );
    }
  }
  // `foliage-cards` — one cutout bind group per albedo (the shared leaf atlas).
  const cutoutBindGroupCache = new WeakMap<GPUTexture, GPUBindGroup>();
  // Lazy per-mesh bind groups for the sceneryMesh depth pass — meshes
  // register asynchronously (GLBs load after attach), so the cache is
  // keyed by the instance-buffer identity and filled on first iteration.
  // #736 — keyed per mesh: grouped meshes share one buffer at different offsets.
  const sceneryMeshBindGroupCache = new Map<string, { buffer: GPUBuffer; bindGroup: GPUBindGroup }>();
  const charactersBoatBindGroup = characters && boatPass
    ? device.createBindGroup({
        label: 'charactersDepth-boat-bg',
        layout: characters.drawLayout,
        entries: [
          { binding: 0, resource: { buffer: boatPass.boat.uniforms } },
          { binding: 1, resource: { buffer: boatPass.boat.skin } },
        ],
      })
    : null;
  const charactersGhostBindGroup = characters && boatPass
    ? device.createBindGroup({
        label: 'charactersDepth-ghost-bg',
        layout: characters.drawLayout,
        entries: [
          { binding: 0, resource: { buffer: boatPass.ghost.uniforms } },
          { binding: 1, resource: { buffer: boatPass.ghost.skin } },
        ],
      })
    : null;
  // #577 D10a — fleet shadow casters. One bind group per
  // `boatPass.fleet[i]` so the depth loop can iterate up to
  // `fleetVisibleCount` members. Bind groups are allocated once at
  // stage creation; `castFleetShadows` on the tier gate decides whether
  // the loop runs each frame.
  const charactersFleetBindGroups = characters && boatPass
    ? boatPass.fleet.map((member, i) =>
        device.createBindGroup({
          label: `charactersDepth-fleet-${i}-bg`,
          layout: characters.drawLayout,
          entries: [
            { binding: 0, resource: { buffer: member.uniforms } },
            { binding: 1, resource: { buffer: member.skin } },
          ],
        }),
      )
    : [];

  const sceneryPoolBindGroups = scenePools.map((pool) =>
    createSceneryDepthPoolBindGroup(device, scenery.poolLayout, {
      centresBuffer: pool.centresBuffer,
      kind: pool.kind,
      speciesIndex: pool.speciesIndex,
    }),
  );
  const atlasView = atlas.view;
  const uniformScratch = new Float32Array(16);
  let disposed = false;

  const payload: ShadowFramePayload = {
    cascades: [],
    cascadeCount: 0,
  };

  return {
    name: 'shadowStage',
    atlas,
    bank,
    scenery,
    characters,
    sceneryMesh,
    payload,
    telemetry,
    encode(ctx: FrameContext) {
      if (disposed) return;
      const count = Math.min(payload.cascadeCount, atlas.cascades);
      // #737 FR2 — this frame's counts, so an unarmed frame reads zero.
      telemetry.draws = 0;
      telemetry.triangles = 0;
      telemetry.instances = 0;
      telemetry.cascadesDrawn = 0;
      telemetry.staticCascadesDrawn = 0;
      telemetry.staticDraws = 0;
      if (count === 0) return;

      // #727 FR2 — a cascade not due this frame keeps last frame's tile.
      const redraw = (i: number): boolean => payload.cascades[i]?.refresh !== false;
      let allRedrawn = true;
      for (let i = 0; i < count; i++) if (!redraw(i)) allRedrawn = false;

      for (let i = 0; i < count; i++) {
        const cascade = payload.cascades[i];
        if (!cascade || !redraw(i)) continue;
        uniformScratch.set(cascade.viewProj, 0);
        ctx.device.queue.writeBuffer(
          bankCascadeBuffers[i]!,
          0,
          uniformScratch as BufferSource,
        );
        ctx.device.queue.writeBuffer(
          sceneryCascadeBuffers[i]!,
          0,
          uniformScratch as BufferSource,
        );
        if (characters && charactersCascadeBuffers[i]) {
          ctx.device.queue.writeBuffer(
            charactersCascadeBuffers[i]!,
            0,
            uniformScratch as BufferSource,
          );
        }
        if (sceneryMesh && sceneryMeshCascadeBuffers[i]) {
          ctx.device.queue.writeBuffer(
            sceneryMeshCascadeBuffers[i]!,
            0,
            uniformScratch as BufferSource,
          );
        }
      }

      let drawCount = 0;
      let triangleCount = 0;
      let instanceCount = 0;
      let cascadesDrawn = 0;
      let staticCascadesDrawn = 0;
      let staticDraws = 0;

      // Bank, scenery pools and the static kit meshes: what the cache holds.
      const drawStatic = (pass: GPURenderPassEncoder, i: number): void => {
        pass.setPipeline(bank.pipeline);
        pass.setBindGroup(0, bankCascadeBindGroups[i]);
        pass.setVertexBuffer(0, bank.positions);
        pass.setVertexBuffer(1, bank.sides);
        pass.setIndexBuffer(bank.indices, bank.indexFormat);
        pass.drawIndexed(bank.indexCount);
        drawCount += 1;
        triangleCount += bank.indexCount / 3;
        instanceCount += 1;

        pass.setPipeline(scenery.pipeline);
        pass.setBindGroup(0, sceneryCascadeBindGroups[i]);
        for (let p = 0; p < sceneryPoolBindGroups.length; p++) {
          pass.setBindGroup(1, sceneryPoolBindGroups[p]);
          const pool = scenePools[p];
          pass.draw(12, pool!.instanceCount);
          drawCount += 1;
          triangleCount += (12 / 3) * pool!.instanceCount;
          instanceCount += pool!.instanceCount;
        }
        // #890 FR3 — buildings depth is handled by the kit-mesh depth path
        // (`sceneryMeshDepth`), not a separate prism pass.
        drawSceneryMeshes(pass, i, staticCache ? 'static' : 'all');
      };

      // #591-fu P1c (updated for #623 Phase 1): GLB-kit scenery depth. One
      // draw per run of each registered caster inside the cascade; per-mesh
      // instance-buffer bind groups are cached lazily since GLBs register
      // asynchronously after `attach`. #688 skips shadow-neutral props.
      const drawSceneryMeshes = (
        pass: GPURenderPassEncoder,
        i: number,
        which: ShadowCasterKind,
        only?: ReadonlySet<string>,
      ): void => {
        if (!sceneryMesh || !sceneryMeshPass || !sceneryMeshCascadeBindGroups[i]) return;
        pass.setPipeline(sceneryMesh.pipeline);
        pass.setBindGroup(0, sceneryMeshCascadeBindGroups[i]);
        // `foliage-cards` — a leaf-card tree switches to the cutout pipeline
        // (same cascade and mesh layouts, plus its atlas), and back after.
        let cutout = false;
        // #727 FR2 — only the cells of each mesh inside this cascade.
        sceneryMeshPass.forEachShadowCasterIn(payload.cascades[i]!.viewProj, (m, runs, runCount) => {
          const wantsCutout = m.cutoutTexture !== null && m.uvBuffer !== null;
          if (wantsCutout !== cutout) {
            pass.setPipeline(wantsCutout ? sceneryMesh.cutoutPipeline : sceneryMesh.pipeline);
            cutout = wantsCutout;
          }
          if (wantsCutout) {
            let textureGroup = cutoutBindGroupCache.get(m.cutoutTexture!);
            if (!textureGroup) {
              textureGroup = createSceneryMeshDepthCutoutBindGroup(device, sceneryMesh, m.cutoutTexture!, `sceneryMeshDepth:cutout:${m.id}`);
              cutoutBindGroupCache.set(m.cutoutTexture!, textureGroup);
            }
            pass.setBindGroup(2, textureGroup);
          }
          let cached = sceneryMeshBindGroupCache.get(m.id);
          if (!cached || cached.buffer !== m.instanceBuffer) {
            cached = {
              buffer: m.instanceBuffer,
              bindGroup: createSceneryMeshDepthMeshBindGroup(
                device,
                sceneryMesh.meshLayout,
                m.instanceBuffer,
                `sceneryMeshDepth:${m.id}`,
                { offset: m.instanceOffset, size: m.instanceSize },
              ),
            };
            sceneryMeshBindGroupCache.set(m.id, cached);
          }
          pass.setBindGroup(1, cached.bindGroup);
          pass.setVertexBuffer(0, m.positionBuffer);
          if (wantsCutout) pass.setVertexBuffer(1, m.uvBuffer);
          pass.setIndexBuffer(m.indexBuffer, m.indexFormat);
          for (let r = 0; r < runCount; r += 1) {
            const first = runs[r * 2];
            const n = runs[r * 2 + 1];
            pass.drawIndexed(m.indexCount, n, 0, 0, first);
            drawCount += 1;
            triangleCount += (m.indexCount / 3) * n!;
            instanceCount += n!;
          }
        }, which, only);
      };

      const drawCharacters = (pass: GPURenderPassEncoder, i: number): void => {
        if (!characters || !boatPass) return;
        pass.setPipeline(characters.pipeline);
        pass.setBindGroup(0, charactersCascadeBindGroups[i]);
        pass.setVertexBuffer(0, characters.positions);
        pass.setIndexBuffer(characters.indices, 'uint16');
        if (boatPass.boatVisible.value && charactersBoatBindGroup) {
          pass.setBindGroup(1, charactersBoatBindGroup);
          pass.drawIndexed(characters.indexCount);
          drawCount += 1;
          triangleCount += characters.indexCount / 3;
          instanceCount += 1;
        }
        if (boatPass.ghostVisible.value && charactersGhostBindGroup) {
          pass.setBindGroup(1, charactersGhostBindGroup);
          pass.drawIndexed(characters.indexCount);
          drawCount += 1;
          triangleCount += characters.indexCount / 3;
          instanceCount += 1;
        }
        // #577 D10a — fleet shadow casters. Draws the same character
        // mesh for each visible fleet member; the per-member uniforms
        // already carry the member's world mat4 from `boatPass`.
        if (castFleetShadows && charactersFleetBindGroups.length > 0) {
          const visibleFleet = Math.min(
            charactersFleetBindGroups.length,
            boatPass.fleetVisibleCount.value | 0,
          );
          for (let m = 0; m < visibleFleet; m += 1) {
            pass.setBindGroup(1, charactersFleetBindGroups[m]);
            pass.drawIndexed(characters.indexCount);
            drawCount += 1;
            triangleCount += characters.indexCount / 3;
            instanceCount += 1;
          }
        }
      };

      for (let i = 0; i < count; i++) {
        if (!redraw(i)) continue;
        const [vx, vy, vw, vh] = cascadeViewport(atlas, i);

        if (staticCache && staticView && staticBlit && staticBlitBindGroup) {
          // #1187 FR3 — the static casters only when this tile's cache is stale.
          if (payload.cascades[i]?.staticRedraw !== false) {
            const before = drawCount;
            const sp = ctx.encoder.beginRenderPass({
              label: `shadow-static:${i}`,
              colorAttachments: [],
              depthStencilAttachment: { view: staticView, depthLoadOp: 'load', depthStoreOp: 'store' },
            });
            sp.setViewport(vx, vy, vw, vh, 0, 1);
            sp.setScissorRect(vx, vy, vw, vh);
            sp.setPipeline(cascadeClear);
            sp.draw(3);
            drawStatic(sp, i);
            sp.end();
            staticCascadesDrawn += 1;
            staticDraws += drawCount - before;
          } else {
            // #1149 — a mesh that just got its first casters goes on top of
            // the kept tile: no clear, nothing else redrawn.
            const added = payload.cascades[i]?.staticAdd;
            if (added && added.size > 0) {
              const before = drawCount;
              const ap = ctx.encoder.beginRenderPass({
                label: `shadow-static-add:${i}`,
                colorAttachments: [],
                depthStencilAttachment: { view: staticView, depthLoadOp: 'load', depthStoreOp: 'store' },
              });
              ap.setViewport(vx, vy, vw, vh, 0, 1);
              ap.setScissorRect(vx, vy, vw, vh);
              drawSceneryMeshes(ap, i, 'static', added);
              ap.end();
              staticDraws += drawCount - before;
            }
          }
          const pass = ctx.encoder.beginRenderPass({
            label: `shadow-cascade:${i}`,
            colorAttachments: [],
            depthStencilAttachment: { view: atlasView, depthLoadOp: 'load', depthStoreOp: 'store' },
          });
          pass.setViewport(vx, vy, vw, vh, 0, 1);
          pass.setScissorRect(vx, vy, vw, vh);
          // The cached static depth replaces the tile, then the movers on top.
          pass.setPipeline(staticBlit);
          pass.setBindGroup(0, staticBlitBindGroup);
          pass.draw(3);
          drawCount += 1;
          cascadesDrawn += 1;
          drawSceneryMeshes(pass, i, 'dynamic');
          drawCharacters(pass, i);
          pass.end();
          continue;
        }

        // Every cascade redrawn: the first pass clears the whole atlas, as
        // before. Some kept: each redrawn tile is cleared on its own.
        const clearAtlas = allRedrawn && i === 0;
        const pass = ctx.encoder.beginRenderPass({
          label: `shadow-cascade:${i}`,
          colorAttachments: [],
          depthStencilAttachment: {
            view: atlasView,
            depthLoadOp: clearAtlas ? 'clear' : 'load',
            depthStoreOp: 'store',
            depthClearValue: 1.0,
          },
        });
        pass.setViewport(vx, vy, vw, vh, 0, 1);
        pass.setScissorRect(vx, vy, vw, vh);
        if (!allRedrawn) {
          pass.setPipeline(cascadeClear);
          pass.draw(3);
        }
        cascadesDrawn += 1;
        const before = drawCount;
        drawStatic(pass, i);
        staticCascadesDrawn += 1;
        staticDraws += drawCount - before;
        drawCharacters(pass, i);
        pass.end();
      }

      telemetry.cascades = count;
      telemetry.cascadesDrawn = cascadesDrawn;
      telemetry.staticCascadesDrawn = staticCascadesDrawn;
      telemetry.staticDraws = staticDraws;
      telemetry.atlasSize = atlas.tileSize;
      telemetry.draws = drawCount;
      telemetry.triangles = triangleCount;
      telemetry.instances = instanceCount;
      telemetry.drawsPerCascade = Math.floor(drawCount / Math.max(1, cascadesDrawn));
      telemetry.atlasBytes = atlas.bytes * (staticTexture ? 2 : 1);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const b of bankCascadeBuffers) b.destroy();
      for (const b of sceneryCascadeBuffers) b.destroy();
      for (const b of charactersCascadeBuffers) b.destroy();
      for (const b of sceneryMeshCascadeBuffers) b.destroy();
      bank.dispose();
      scenery.dispose();
      characters?.dispose();
      sceneryMesh?.dispose();
      staticTexture?.destroy();
    },
  };
};
