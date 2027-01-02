(function () {
  // WebXR harness for the webxr-entry specs: a fake `navigator.xr` whose
  // `requestSession` records its arguments on `window.__fakeXr
  // .requestSessionCalls`, and a fake `window.XRGPUBinding` whose layer
  // textures come from the page's real `GPUDevice.createTexture`, so the
  // engine's real WebGPU commands (clear, copy, frame graph) run against
  // real textures while the session itself stays fake.
  try {
    window.__PLAYWRIGHT_TESTING = true;
  } catch (e) {
    /* ignore */
  }

  const requestSessionCalls = [];
  const gpuErrors = [];
  window.__fakeXr = { requestSessionCalls, gpuErrors, eyeTextures: {} };

  let nextHandle = 1;
  const frameCallbacks = new Map();

  // An eye `offsetX` from the seat's centre line, 1.2 m up, looking down -Z
  // with a 90 degree field of view and WebGPU's 0..1 depth range.
  function makeView(eye, offsetX) {
    const near = 0.05;
    const far = 2000;
    const translation = (x, y) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1]);
    return {
      eye,
      projectionMatrix: new Float32Array([
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, far / (near - far), -1, 0, 0, (far * near) / (near - far), 0,
      ]),
      transform: {
        position: { x: offsetX, y: 1.2, z: 0, w: 1 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        matrix: translation(offsetX, 1.2),
        inverse: { matrix: translation(-offsetX, -1.2) },
      },
    };
  }
  const views = [makeView('left', -0.032), makeView('right', 0.032)];
  const xrFrame = { getViewerPose: () => ({ views }) };

  function makeFakeSession() {
    const listeners = new Map();
    const session = {
      ended: false,
      enabledFeatures: ['webgpu', 'layers'],
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(event) {
        listeners.get(event.type)?.forEach((fn) => fn(event));
        return true;
      },
      requestAnimationFrame(cb) {
        const handle = nextHandle++;
        // The display's own frames stand in for the headset's.
        frameCallbacks.set(
          handle,
          window.requestAnimationFrame((time) => {
            frameCallbacks.delete(handle);
            if (!session.ended) cb(time, xrFrame);
          }),
        );
        return handle;
      },
      cancelAnimationFrame(handle) {
        window.cancelAnimationFrame(frameCallbacks.get(handle));
        frameCallbacks.delete(handle);
      },
      requestReferenceSpace() {
        return Promise.resolve({ type: 'local-floor' });
      },
      updateRenderState() {
        return Promise.resolve();
      },
      end() {
        session.ended = true;
        session.dispatchEvent({ type: 'end' });
        return Promise.resolve();
      },
    };
    return session;
  }

  const session = makeFakeSession();

  // The engine creates the panel's own textures with RENDER_ATTACHMENT |
  // COPY_SRC | COPY_DST; the fake's layer textures must accept the copies
  // into them (COPY_DST + RENDER_ATTACHMENT for the canvas upload, COPY_DST
  // as the target of the texture-to-texture copy).
  const SUB_IMAGE_USAGE = 0x10 | 0x02 | 0x01; // RENDER_ATTACHMENT | COPY_DST | COPY_SRC

  class FakeXRGPUBinding {
    constructor(_session, device) {
      this.device = device;
      window.__fakeXr.device = device;
      device.addEventListener('uncapturederror', (event) => gpuErrors.push(event.error.message));
    }
    get usesDepthValues() {
      return false;
    }
    get nativeProjectionScaleFactor() {
      return 1;
    }
    createProjectionLayer(init) {
      return { colorFormat: init.colorFormat, textures: new Map(), textureWidth: 640, textureHeight: 640, destroy() {} };
    }
    createQuadLayer(init) {
      return Object.assign({}, init, { textures: new Map(), textureWidth: 1024, textureHeight: 512, destroy() {} });
    }
    // One texture per layer and eye, in the format the layer was asked for.
    subImage(layer, key) {
      const { textureWidth: width, textureHeight: height } = layer;
      let colorTexture = layer.textures.get(key);
      if (!colorTexture) {
        colorTexture = this.device.createTexture({
          size: { width, height },
          format: layer.colorFormat,
          usage: SUB_IMAGE_USAGE,
        });
        layer.textures.set(key, colorTexture);
      }
      return {
        colorTexture,
        depthStencilTexture: null,
        viewport: { x: 0, y: 0, width, height },
        getViewDescriptor: () => ({
          dimension: '2d',
          baseMipLevel: 0,
          mipLevelCount: 1,
          baseArrayLayer: 0,
          arrayLayerCount: 1,
        }),
      };
    }
    getViewSubImage(layer, view) {
      const sub = this.subImage(layer, view.eye);
      window.__fakeXr.eyeTextures[view.eye] = sub.colorTexture;
      return sub;
    }
    getSubImage(layer) {
      return this.subImage(layer, 'quad');
    }
    getPreferredColorFormat() {
      return 'bgra8unorm';
    }
  }

  window.XRGPUBinding = FakeXRGPUBinding;

  /** The RGB spread (max - min) of what an eye shows: 0 is a blank eye. */
  window.__fakeXr.eyeContrast = async (eye) => {
    const { device, eyeTextures } = window.__fakeXr;
    const { width, height } = eyeTextures[eye];
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
    const buffer = device.createBuffer({ size: bytesPerRow * height, usage: 0x01 | 0x08 }); // MAP_READ | COPY_DST
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: eyeTextures[eye] }, { buffer, bytesPerRow }, { width, height });
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(0x01);
    const bytes = new Uint8Array(buffer.getMappedRange());
    let min = 255;
    let max = 0;
    for (let i = 0; i < bytes.length; i += 1) {
      if (i % 4 === 3) continue;
      min = Math.min(min, bytes[i]);
      max = Math.max(max, bytes[i]);
    }
    buffer.destroy();
    return max - min;
  };

  Object.defineProperty(navigator, 'xr', {
    configurable: true,
    value: {
      // `isSessionSupported` never prompts on a real runtime either.
      isSessionSupported: () => Promise.resolve(true),
      requestSession(mode, options) {
        requestSessionCalls.push([mode, options]);
        return Promise.resolve(session);
      },
    },
  });
})();
