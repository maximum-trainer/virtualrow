// How to check a browser has WebGPU, published at /virtualrow/webgpu.html.
// The live check on the page is webgpuCheck.ts, the engine's own adapter test.
import { loadSiteData } from '../../../../lib/site/siteData.server';
import { WEBGPU_CHECK_JS } from '../../../../lib/site/webgpuCheck';

export function load() {
  const { content } = loadSiteData();
  return { content, checkScript: WEBGPU_CHECK_JS };
}
