// The website's WebGPU check and guide (/virtualrow/webgpu.html): a live check
// that runs the same adapter test the engine runs before a row, and the steps
// to take for each result. Rendered from its real server load; the inline
// check script is run against fake `navigator.gpu` objects.
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Page from '../routes/(site)/site/webgpu/+page.svelte';
import { load } from '../routes/(site)/site/webgpu/+page.server';
import { PAGES } from '../../scripts/publish-site.mjs';
import { SOFTWARE_HINTS } from '../lib/renderer/engine/device';
import { WEBGPU_CHECK_JS, WEBGPU_CHECK_STATES } from '../lib/site/webgpuCheck';

const root = process.cwd();

function renderPage(): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = render(Page, { props: { data: load() } as never }).container.innerHTML;
  return container;
}

/** Mount the page's check box, run the inline script with a fake navigator, return the box once settled. */
async function runCheck(nav: { gpu?: unknown; bluetooth?: unknown }): Promise<HTMLElement> {
  const page = renderPage();
  const box = page.querySelector<HTMLElement>('#webgpu-check');
  if (!box) throw new Error('no #webgpu-check');
  document.body.replaceChildren(box);
  new Function('navigator', 'document', WEBGPU_CHECK_JS)(nav, document);
  for (let i = 0; i < 10 && box.dataset['state'] === 'pending'; i += 1) await Promise.resolve();
  return box;
}

const visible = (box: HTMLElement): string[] =>
  [...box.querySelectorAll<HTMLElement>('[data-when]')].filter((el) => !el.hidden).map((el) => el.dataset['when'] ?? '');

const adapter = (info: Partial<GPUAdapterInfo>, extra: Record<string, unknown> = {}) => ({
  requestAdapter: () => Promise.resolve({ info, ...extra }),
});

afterEach(() => document.body.replaceChildren());

describe('webgpu.html', () => {
  it('is published at the Pages root and linked from the FAQ, the requirements, the device guide and the app', () => {
    expect(PAGES).toContainEqual(['site/webgpu.html', 'webgpu.html']);
    const content = readFileSync(join(root, 'docs/site/content.json'), 'utf8');
    expect(content.match(/\/virtualrow\/webgpu\.html/g)?.length).toBeGreaterThanOrEqual(2);
    expect(readFileSync(join(root, 'src/routes/(site)/site/devices/+page.svelte'), 'utf8')).toContain('webgpu.html');
    expect(readFileSync(join(root, 'src/lib/ui/WebGpuUnsupported.svelte'), 'utf8')).toContain('webgpu.html');
  });

  it('ships the check inline, with a message for every result, and only "checking" shown before it runs', () => {
    const page = renderPage();
    const box = page.querySelector<HTMLElement>('#webgpu-check');
    expect(box?.dataset['state']).toBe('pending');
    const whens = [...(box?.querySelectorAll<HTMLElement>('[data-when]') ?? [])].map((el) => el.dataset['when']);
    expect(new Set(whens)).toEqual(new Set(['pending', ...WEBGPU_CHECK_STATES]));
    expect(visible(box!)).toEqual(['pending']);
  });

  it('the check uses the engine\'s own software-adapter list', () => {
    for (const hint of SOFTWARE_HINTS) expect(WEBGPU_CHECK_JS).toContain(JSON.stringify(hint));
  });

  it('no navigator.gpu → "missing"', async () => {
    const box = await runCheck({});
    expect(box.dataset['state']).toBe('missing');
    expect(visible(box)).toEqual(['missing']);
  });

  it('no adapter, or a refused request → "no-adapter"', async () => {
    expect((await runCheck({ gpu: { requestAdapter: () => Promise.resolve(null) } })).dataset['state']).toBe('no-adapter');
    expect((await runCheck({ gpu: { requestAdapter: () => Promise.reject(new Error('x')) } })).dataset['state']).toBe('no-adapter');
  });

  it('a fallback or software adapter → "software", as the engine declines it', async () => {
    expect((await runCheck({ gpu: adapter({ vendor: 'google', architecture: '' }, { isFallbackAdapter: true }) })).dataset['state']).toBe('software');
    expect((await runCheck({ gpu: adapter({ vendor: 'google', architecture: 'swiftshader' }) })).dataset['state']).toBe('software');
    expect((await runCheck({ gpu: adapter({ vendor: 'mesa', description: 'llvmpipe (LLVM 17)' }) })).dataset['state']).toBe('software');
  });

  it('a hardware adapter → "ok", naming the chip as text', async () => {
    const box = await runCheck({ gpu: adapter({ vendor: 'nvidia', architecture: '<b>turing</b>' }), bluetooth: {} });
    expect(box.dataset['state']).toBe('ok');
    const name = box.querySelector('[data-when="ok"] [data-fill="adapter"]');
    expect(name?.textContent).toBe('nvidia / <b>turing</b>');
    expect(name?.querySelector('b')).toBeNull();
  });

  it('says whether the browser can pair a rower (Web Bluetooth)', async () => {
    const shownBt = (box: HTMLElement) =>
      [...box.querySelectorAll<HTMLElement>('[data-bt]')].filter((el) => !el.hidden).map((el) => el.dataset['bt']);
    expect(shownBt(await runCheck({ gpu: adapter({ vendor: 'apple' }) }))).toEqual(['no']);
    expect(shownBt(await runCheck({ gpu: adapter({ vendor: 'intel' }), bluetooth: {} }))).toEqual(['yes']);
  });

  it('has a fix section for every failing result, linked from its message', () => {
    const page = renderPage();
    for (const state of WEBGPU_CHECK_STATES.filter((s) => s !== 'ok')) {
      expect(page.querySelector(`#fix-${state}`), state).not.toBeNull();
      expect(page.querySelector(`[data-when="${state}"] a[href="#fix-${state}"]`), state).not.toBeNull();
    }
  });

  it('names the browser settings and pages a rower would look for', () => {
    const text = renderPage().textContent ?? '';
    for (const s of ['chrome://gpu', 'Use graphics acceleration when available', 'Hardware accelerated', 'Safari 26', 'Firefox', 'Android']) {
      expect(text, s).toContain(s);
    }
  });

  it('quotes the screen the app shows when it cannot row', () => {
    expect(readFileSync(join(root, 'src/lib/ui/WebGpuUnsupported.svelte'), 'utf8')).toContain('WebGPU is required to row');
    expect(renderPage().textContent).toContain('WebGPU is required to row');
  });
});
