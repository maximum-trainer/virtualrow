export { attach, default, isSceneryRoute } from './engine/attach';
export type { RideAttach, RideAttachOpts, RideRenderer, SceneryRoute } from './engine/attach';
export type { RideFrame } from './engine/rideFrame';
export {
  CAMERA_VIEWS,
  isCameraView,
  nextView,
  type CameraView,
} from './engine/camera';
export type { WebGPUFallbackReason, WebGPUHealth } from './engine/health';
export { buildSmokeFoliagePools, type PoolInput } from './plan/instancePools';
// #890 FR3 — the extrusion-pool API (BuildingSpec/BuildingProfile/etc.) is
// retired; buildings ship through the kit's `sceneryMeshPass`. Callers that
// still produced specs for a smoke page can import from
// `src/lib/scenery/buildingKit` directly.
export { tierCapsFor, type BuildingTierCaps } from './engine/tierCaps';
