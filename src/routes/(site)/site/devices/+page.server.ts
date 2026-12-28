// #1691 FR7: the device guide, published at /virtualrow/devices.html. Each
// tier's features come from the engine's tier tables and each device's tier
// from the app's own starting estimate (or a recorded device check), so the
// page cannot drift from the code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSiteData } from '../../../../lib/site/siteData.server';
import { deviceRows, tierFeatures, type DeviceEntry } from '../../../../lib/site/deviceGuide';
import { KNOWN_TIERS } from '../../../../lib/renderer/engine/shadowConfig';
import { TIER_LABELS } from '../../../../lib/domain/performanceTier';
import { PROBE_TIERS } from '../../../../lib/domain/tierProbeSearch';

export function load() {
  const { content } = loadSiteData();
  const file: { devices: DeviceEntry[] } = JSON.parse(readFileSync(join(process.cwd(), 'docs/site/devices.json'), 'utf8'));
  const tiers = KNOWN_TIERS.map((tier) => ({
    tier,
    label: TIER_LABELS[tier],
    autoPicks: PROBE_TIERS.some((t) => t === tier),
    features: tierFeatures(tier),
  }));
  return { content, tiers, devices: deviceRows(file.devices) };
}
