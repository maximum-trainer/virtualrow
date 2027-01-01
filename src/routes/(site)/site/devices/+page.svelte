<!-- #1691 FR7: which graphics tier a phone, tablet or laptop gets. Facts come from the engine's own tables. -->
<script lang="ts">
  import SiteShell from '../../../../lib/site/SiteShell.svelte';
  import { SITE_ROOT } from '../../../../lib/site/siteContent';

  let { data } = $props();
  const c = $derived(data.content);
  const forms = [
    { form: 'phone', title: 'Phones' },
    { form: 'tablet', title: 'Tablets' },
    { form: 'laptop', title: 'Laptops and Chromebooks' },
  ] as const;
  const label = (tier: string | null): string => data.tiers.find((t) => t.tier === tier)?.label ?? '';
</script>

<SiteShell
  title="Will it run on my device? · VirtualRow"
  description="Which VirtualRow graphics tier phones, tablets and laptops from 2020 on get, what each tier draws, and how Auto picks one."
  canonical={new URL('devices.html', c.site.canonical).href}
  socialImage={c.site.socialImage}
  socialImageAlt={c.site.socialImageAlt}
  nav={[
    { href: SITE_ROOT, label: 'Home' },
    { href: `${SITE_ROOT}webgpu.html`, label: 'Check WebGPU' },
    { href: `${SITE_ROOT}developers.html`, label: 'Developers' },
    { href: c.site.repoUrl, label: 'GitHub' },
  ]}
  footerLinks={c.footer.links}
  support={{ href: c.site.supportUrl, label: c.site.supportLabel }}
>
  <section class="hero" aria-labelledby="devices-heading">
    <div class="wrap">
      <span class="badge">Devices</span>
      <h1 id="devices-heading">Will it run on my device?</h1>
      <p class="sub">
        VirtualRow draws the river in {data.tiers.length} graphics tiers, from {data.tiers[0]?.label} to {data.tiers.at(-1)?.label}.
        With graphics on Auto it checks your device before your first row and picks the most detailed tier that holds a smooth
        30 frames a second. Below is what each tier draws, and where a range of phones, tablets and laptops from the last
        seven years start.
      </p>
    </div>
  </section>

  <section id="auto" aria-labelledby="auto-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Auto</span>
        <h2 id="auto-heading">How Auto picks a tier</h2>
      </div>
      <ol class="device-steps" data-testid="auto-steps">
        <li>It reads what your browser says about the graphics chip and the screen, and makes a first guess. That guess is the tier listed for each device below.</li>
        <li>Behind the loading screen it draws a short demo scene at that tier and times it, then tries the next tier up or down until it finds the most detailed one that holds 30 frames a second.</li>
        <li>Phones and tablets heat up as you row, so they start one tier below that pick. After a smooth row of at least three minutes, the next row uses the pick.</li>
        <li>If a row struggles, the picture softens first, and the next row starts a tier lower. The tier is never raised in the middle of a row.</li>
        <li>The result is kept for 30 days, or until the browser switches to another graphics chip.</li>
      </ol>
      <p>
        You can choose a tier yourself, or press <strong>Check this device again</strong>, under Settings, Graphics. {label('ultra')} is
        never picked by Auto: choose it yourself on a powerful desktop graphics card.
      </p>
    </div>
  </section>

  <section id="tiers" class="alt" aria-labelledby="tiers-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Tiers</span>
        <h2 id="tiers-heading">What each tier draws</h2>
        <p class="intro">Every tier has the same sky, water colours, rowers and up to three ghost boats.</p>
      </div>
      <div class="tier-grid" data-testid="tier-list">
        {#each data.tiers as t (t.tier)}
          <article class="tier-card" data-tier={t.tier}>
            <h3>{t.label}{#if !t.autoPicks}<span class="tier-note"> (choose it yourself)</span>{/if}</h3>
            <ul>
              {#each t.features as f (f)}<li>{f}</li>{/each}
            </ul>
          </article>
        {/each}
      </div>
    </div>
  </section>

  <section id="devices" aria-labelledby="device-table-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Devices</span>
        <h2 id="device-table-heading">Devices from {Math.min(...data.devices.map((d) => d.year))} to {Math.max(...data.devices.map((d) => d.year))}</h2>
        <p class="intro">
          <strong>Measured</strong> means Auto's check was run on that device. <strong>Estimate</strong> is the app's own first guess
          from the graphics chip and screen size: Auto still measures your device before it settles. iPhones and iPads don't say
          which chip they have, so they all start from the same guess.
        </p>
      </div>
      {#each forms as f (f.form)}
        <h3>{f.title}</h3>
        <div class="table-scroll">
          <table class="device-table" data-testid="device-table-{f.form}">
            <thead>
              <tr>
                <th scope="col">Year</th>
                <th scope="col">Device</th>
                <th scope="col">Graphics</th>
                <th scope="col">Tier</th>
                <th scope="col">Basis</th>
                {#if f.form !== 'laptop'}<th scope="col">First rows</th>{/if}
                <th scope="col">Pairs a rower</th>
              </tr>
            </thead>
            <tbody>
              {#each data.devices.filter((d) => d.form === f.form) as d (d.name + d.year)}
                <tr data-tier={d.tier}>
                  <td>{d.year}</td>
                  <td>{d.name}{#if d.webgpu !== 'yes'}<span class="tier-note"> (WebGPU not yet confirmed on this chip)</span>{/if}</td>
                  <td>{d.gpu}</td>
                  <td>{d.tierLabel}</td>
                  <td>{d.basis === 'measured' ? 'Measured' : 'Estimate'}</td>
                  {#if f.form !== 'laptop'}<td>{d.firstRowTier ? label(d.firstRowTier) : d.tierLabel}</td>{/if}
                  <td>{d.pairsRower ? 'Yes' : 'No'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/each}
    </div>
  </section>

  <section id="cannot" class="alt" aria-labelledby="cannot-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Limits</span>
        <h2 id="cannot-heading">When it can't run</h2>
      </div>
      <ul class="device-limits" data-testid="device-limits">
        <li>
          <strong>No WebGPU.</strong> The 3D river needs WebGPU: Chrome or Edge on Windows, macOS and ChromeOS, Chrome on Android 12 or
          later with a Qualcomm or Arm graphics chip, Safari 26, or Firefox on Windows. Without it the row page says
          "WebGPU is required to row" and the rest of the app still works.
          <a href="{SITE_ROOT}webgpu.html">Check whether your browser has WebGPU</a>.
        </li>
        <li>
          <strong>Software graphics only.</strong> A browser that draws with the processor instead of a graphics chip (remote
          desktops, some virtual machines) gets the same message: it would be far too slow to row with.
        </li>
        <li>
          <strong>No Bluetooth to pair a rower.</strong> Pairing a rower needs Web Bluetooth, which no iPhone or iPad browser, Safari
          or Firefox has, so those browsers can't connect your rower.
        </li>
      </ul>
    </div>
  </section>
</SiteShell>

<style>
  .device-steps { margin: 0 0 1rem; padding-left: 1.25rem; display: flex; flex-direction: column; gap: 0.5rem; line-height: 1.5; }
  .tier-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); gap: 1rem; }
  .tier-card { border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 12px; padding: 1rem 1.1rem; }
  .tier-card h3 { margin: 0 0 0.5rem; }
  .tier-card ul { margin: 0; padding-left: 1.1rem; line-height: 1.5; font-size: 0.92rem; }
  .tier-note { font-weight: 400; font-size: 0.85em; opacity: 0.8; }
  .table-scroll { overflow-x: auto; margin-bottom: 1.5rem; }
  .device-table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
  .device-table th, .device-table td { text-align: left; padding: 0.45rem 0.6rem; border-bottom: 1px solid rgba(255, 255, 255, 0.1); white-space: nowrap; }
  .device-table td:nth-child(2) { white-space: normal; }
  #devices h3 { margin: 1.25rem 0 0.5rem; }
  .device-limits { padding-left: 1.25rem; line-height: 1.6; display: flex; flex-direction: column; gap: 0.6rem; }
</style>
