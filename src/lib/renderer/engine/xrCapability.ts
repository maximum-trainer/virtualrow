/** What this device can do for an immersive session drawn with WebGPU. */
export type XrCapability = 'vr-ready' | 'vr-without-webgpu' | 'no-vr';

export interface XrCapabilityHost {
  readonly navigator?: { readonly xr?: XRSystem | undefined } | undefined;
}

export const detectXrCapability = (host: XrCapabilityHost | undefined): Promise<XrCapability> => {
  const xr = host?.navigator?.xr;
  if (!xr) return Promise.resolve('no-vr');
  const binding = typeof XRGPUBinding !== 'undefined';
  // `isSessionSupported` never prompts; a runtime that refuses the question answers no.
  return xr.isSessionSupported('immersive-vr').then(
    (supported) => (supported ? (binding ? 'vr-ready' : 'vr-without-webgpu') : 'no-vr'),
    () => 'no-vr',
  );
};

let probed: Promise<XrCapability> | null = null;

/** Once per page. The default host is the real global. */
export const xrCapability = (host: XrCapabilityHost | undefined = globalThis): Promise<XrCapability> =>
  (probed ??= detectXrCapability(host));

/** Tests only. */
export const resetXrCapabilityForTests = (): void => {
  probed = null;
};
