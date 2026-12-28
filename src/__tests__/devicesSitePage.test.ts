// #1691 FR7 / AC6 — the website's device guide: rendered from its real server
// load, and held to the engine's own tables so it cannot drift from the code.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Page from '../routes/(site)/site/devices/+page.svelte';
import { load } from '../routes/(site)/site/devices/+page.server';
import { PAGES } from '../../scripts/publish-site.mjs';
import { KNOWN_TIERS } from '../lib/renderer/engine/shadowConfig';
import { TIER_LABELS, isPerformanceMode, tierBelow } from '../lib/domain/performanceTier';
import { deviceRow, tierFeatures, type DeviceEntry } from '../lib/site/deviceGuide';
import { estimateStartTier } from '../lib/domain/gpuStartTier';
import { tierCapsFor } from '../lib/renderer/engine/tierCaps';

const root = process.cwd();
const file: { devices: DeviceEntry[] } = JSON.parse(readFileSync(join(root, 'docs/site/devices.json'), 'utf8'));

describe('devices.html', () => {
  const data = load();
  // A detached copy: auto-cleanup empties the live DOM after every test.
  const container = document.createElement('div');
  container.innerHTML = render(Page, { props: { data } as never }).container.innerHTML;

  it('is published at the Pages root and linked from the FAQ and the developers page', () => {
    expect(PAGES).toContainEqual(['site/devices.html', 'devices.html']);
    const content = readFileSync(join(root, 'docs/site/content.json'), 'utf8');
    expect(content.match(/\/virtualrow\/devices\.html/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('lists every tier the engine has, each with the features its tier tables give', () => {
    const cards = [...container.querySelectorAll('[data-testid="tier-list"] [data-tier]')];
    expect(cards.map((c) => c.getAttribute('data-tier'))).toEqual([...KNOWN_TIERS]);
    for (const card of cards) {
      const tier = card.getAttribute('data-tier');
      if (!isPerformanceMode(tier)) throw new Error(`unknown tier ${tier}`);
      expect(card.querySelector('h3')?.textContent).toContain(TIER_LABELS[tier]);
      expect([...card.querySelectorAll('li')].map((li) => li.textContent)).toEqual([...tierFeatures(tier)]);
    }
  });

  it("the features follow the engine: shadows, reflections and the pixel cap are read from tierCaps", () => {
    expect(tierFeatures('basic')).toContain('No sun shadows');
    expect(tierFeatures('medium')[0]).toMatch(/^Sun shadows/);
    expect(tierFeatures('high')).toContain('Reflections of the scene in the water');
    expect(tierFeatures('medium')).not.toContain('Reflections of the scene in the water');
    for (const tier of KNOWN_TIERS) expect(tierFeatures(tier)).toContain(`Up to ${tierCapsFor(tier).maxPixelRatio}x screen sharpness`);
  });

  it('marks ultra as a choice Auto never makes', () => {
    const ultra = container.querySelector('[data-testid="tier-list"] [data-tier="ultra"] h3')?.textContent ?? '';
    expect(ultra).toContain('choose it yourself');
  });

  it('covers phones, tablets and laptops from 2020 to at least 2025', () => {
    for (const form of ['phone', 'tablet', 'laptop']) {
      expect(container.querySelectorAll(`[data-testid="device-table-${form}"] tbody tr`).length).toBeGreaterThanOrEqual(5);
    }
    const years = file.devices.map((d) => d.year);
    expect(Math.min(...years)).toBe(2020);
    expect(Math.max(...years)).toBeGreaterThanOrEqual(2025);
  });

  it('every device row names a tier the engine has, and an estimate is the app\'s own starting estimate', () => {
    for (const d of file.devices) {
      const row = deviceRow(d);
      expect(KNOWN_TIERS).toContain(row.tier);
      if (d.measured) {
        expect(isPerformanceMode(d.measured.tier), d.name).toBe(true);
        expect(row.basis).toBe('measured');
        expect(d.measured.by).toMatch(/^#\d+$/);
      } else {
        expect(row.basis).toBe('estimate');
        const ratio = Math.min(Math.max(d.dpr, 1), 1.5);
        const expected = estimateStartTier({
          vendor: d.vendor,
          architecture: d.architecture,
          device: '',
          description: '',
          maxTextureDimension2D: 8192,
          backingPixels: d.viewport[0] * d.viewport[1] * ratio * ratio,
          handheld: d.form !== 'laptop',
        }).tier;
        expect(row.tier, d.name).toBe(expected);
      }
    }
  });

  it('the measured rows are the GPU classes the #1629 check ran on, named generically', () => {
    const measured = file.devices.filter((d) => d.measured).map((d) => [d.architecture, d.measured?.tier]);
    expect(measured).toEqual([
      ['gen-9', 'medium'],
      ['turing', 'extra-high'],
    ]);
    // A measured row names a class of device, never a person, a host name or an exact model.
    const page = container.textContent ?? '';
    for (const d of file.devices.filter((x) => x.measured)) expect(d.name).toMatch(/^Laptop on its (integrated|discrete) graphics$/);
    expect(page).not.toMatch(/Measured \(#/);
    for (const d of file.devices.filter((x) => x.measured)) expect(d.gpu).toMatch(/^(Intel UHD \(gen 9\)|NVIDIA GeForce RTX 20 series)$/);
    expect(JSON.stringify(file)).not.toMatch(/'s (laptop|phone|tablet|pc)/i);
  });

  it('phones and tablets show the tier their first rows use: one below (FR5)', () => {
    const phone = deviceRow(file.devices.find((d) => d.form === 'phone' && d.vendor === 'qualcomm')!);
    expect(phone.firstRowTier).toBe(tierBelow(phone.tier));
    expect(deviceRow(file.devices.find((d) => d.form === 'laptop')!).firstRowTier).toBeNull();
  });

  it('says iPhones and iPads cannot pair a rower (no Web Bluetooth), as the FAQ does', () => {
    for (const d of file.devices) {
      expect(deviceRow(d).pairsRower, d.name).toBe(d.platform !== 'ios' && d.platform !== 'ipados');
    }
    expect(container.querySelector('[data-testid="device-limits"]')?.textContent).toContain('Web Bluetooth');
  });

  it('the "can\'t run" copy quotes the screen the app shows', () => {
    const screen = readFileSync(join(root, 'src/lib/ui/WebGpuUnsupported.svelte'), 'utf8');
    expect(screen).toContain('WebGPU is required to row');
    expect(container.querySelector('[data-testid="device-limits"]')?.textContent).toContain('WebGPU is required to row');
  });

  it('names the Settings control the app has', () => {
    expect(readFileSync(join(root, 'src/lib/ui/GraphicsQualityPicker.svelte'), 'utf8')).toContain('Check this device again');
    expect(container.textContent).toContain('Check this device again');
  });
});
