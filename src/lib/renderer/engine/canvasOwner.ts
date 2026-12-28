/**
 * #1658 — which scene a canvas's WebGPU context belongs to.
 *
 * A canvas has one `GPUCanvasContext`, and `configure` binds it to one
 * device. When a second scene is attached to the same canvas (a late route
 * rebuilt in place while the first scene is still warming up), the second
 * scene's `configure` takes the context over. Any frame the first scene
 * still draws then gets a swap-chain texture that belongs to the new device,
 * and Chrome rejects the composite pass ("cannot be used with [Device]")
 * and the frame's whole command buffer.
 *
 * Each scene claims its canvas when it configures the context, and draws
 * only while its claim is the latest one. The newest claim wins because it
 * made the newest `configure` call, which is the one the context now holds.
 */
export interface CanvasClaim {
  /** True while no later scene has configured this canvas. */
  owns(): boolean;
  /** Forget the claim if it is still the latest; a no-op otherwise. */
  release(): void;
}

const owners = new WeakMap<object, symbol>();

/** Claim `canvas` for the scene that has just configured its context. */
export const claimCanvas = (canvas: object): CanvasClaim => {
  const token = Symbol('canvas-claim');
  owners.set(canvas, token);
  return {
    owns: () => owners.get(canvas) === token,
    release: () => {
      if (owners.get(canvas) === token) owners.delete(canvas);
    },
  };
};
