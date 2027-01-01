<!-- Does my browser have WebGPU? A live check (webgpuCheck.ts, the engine's own adapter test) and what to do for each result. -->
<script lang="ts">
  import SiteShell from '../../../../lib/site/SiteShell.svelte';
  import { SITE_ROOT } from '../../../../lib/site/siteContent';

  let { data } = $props();
  const c = $derived(data.content);

  const browsers = [
    { name: 'Chrome or Edge', systems: 'Windows, macOS, ChromeOS', webgpu: 'On by default since version 113', rower: 'Yes' },
    { name: 'Chrome', systems: 'Android 12 or later', webgpu: 'On by default since version 121 on phones and tablets with a Qualcomm or Arm graphics chip', rower: 'Yes' },
    { name: 'Chrome or Edge', systems: 'Linux', webgpu: 'On for some newer graphics chips; on others it is still behind a flag (see below)', rower: 'Yes' },
    { name: 'Safari 26', systems: 'macOS, iOS and iPadOS 26', webgpu: 'On by default. Older versions of Safari don\'t have it', rower: 'No' },
    { name: 'Firefox', systems: 'Windows; recent versions on Macs with Apple silicon', webgpu: 'On by default on Windows since version 141. Not yet on Linux', rower: 'No' },
    { name: 'Any browser on iPhone or iPad', systems: 'iOS and iPadOS', webgpu: 'Chrome, Edge and Firefox there use Safari\'s engine, so they need iOS 26 too', rower: 'No' },
  ];
</script>

<SiteShell
  title="Does my browser have WebGPU? · VirtualRow"
  description="Check in one click whether your browser can draw VirtualRow's 3D river with WebGPU, and what to change if it can't."
  canonical={new URL('webgpu.html', c.site.canonical).href}
  socialImage={c.site.socialImage}
  socialImageAlt={c.site.socialImageAlt}
  nav={[
    { href: SITE_ROOT, label: 'Home' },
    { href: `${SITE_ROOT}devices.html`, label: 'Devices' },
    { href: `${SITE_ROOT}developers.html`, label: 'Developers' },
    { href: c.site.repoUrl, label: 'GitHub' },
  ]}
  footerLinks={c.footer.links}
  support={{ href: c.site.supportUrl, label: c.site.supportLabel }}
  extraScript={data.checkScript}
>
  <section class="hero" aria-labelledby="webgpu-heading">
    <div class="wrap">
      <span class="badge">WebGPU</span>
      <h1 id="webgpu-heading">Does my browser have WebGPU?</h1>
      <p class="sub">
        VirtualRow draws the river with WebGPU, the browser's modern graphics interface. Without it the row page says
        "WebGPU is required to row", although routes, settings and your past rows still work. This page checks your browser
        the same way the app does before a row, and says what to change if it can't.
      </p>
    </div>
  </section>

  <section id="check" aria-labelledby="check-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Check</span>
        <h2 id="check-heading">This browser</h2>
      </div>
      <div id="webgpu-check" class="check-box" data-state="pending" aria-live="polite">
        <div data-when="pending">
          <p><strong>Checking…</strong></p>
          <noscript><p>The check needs JavaScript. Turn it on, or follow the steps below.</p></noscript>
        </div>
        <div data-when="ok" class="check-ok" hidden>
          <p><strong>✓ WebGPU works here.</strong> Your browser offers a hardware graphics chip (<span data-fill="adapter"></span>), so you can row.</p>
          <p>Graphics on Auto picks a tier for this device before your first row: <a href="{SITE_ROOT}devices.html">see what each tier draws</a>.</p>
        </div>
        <div data-when="missing" class="check-bad" hidden>
          <p><strong>✗ This browser doesn't offer WebGPU.</strong> It is too old, or it doesn't have WebGPU on this system yet.</p>
          <p><a href="#fix-missing">How to get it</a></p>
        </div>
        <div data-when="no-adapter" class="check-bad" hidden>
          <p><strong>✗ WebGPU is there, but no graphics chip answered.</strong> Graphics acceleration may be off, or the browser has blocked your graphics driver.</p>
          <p><a href="#fix-no-adapter">How to fix it</a></p>
        </div>
        <div data-when="software" class="check-bad" hidden>
          <p><strong>✗ Only software graphics.</strong> The browser draws with the processor (<span data-fill="adapter"></span>), which is far too slow to row with, so the app won't start a row on it.</p>
          <p><a href="#fix-software">How to fix it</a></p>
        </div>
        <p data-bt="yes" hidden>This browser can also pair a Bluetooth rower.</p>
        <p data-bt="no" hidden>This browser can't pair a Bluetooth rower (it has no Web Bluetooth). Use Chrome or Edge on Windows, macOS, ChromeOS or Android to connect one.</p>
      </div>
    </div>
  </section>

  <section id="browsers" class="alt" aria-labelledby="browsers-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Browsers</span>
        <h2 id="browsers-heading">Which browsers have WebGPU</h2>
        <p class="intro">The best choice is an up-to-date Chrome or Edge: it has WebGPU and can pair your rower.</p>
      </div>
      <div class="table-scroll">
        <table class="browser-table" data-testid="browser-table">
          <thead>
            <tr><th scope="col">Browser</th><th scope="col">On</th><th scope="col">WebGPU</th><th scope="col">Pairs a rower</th></tr>
          </thead>
          <tbody>
            {#each browsers as b (b.name + b.systems)}
              <tr><td>{b.name}</td><td>{b.systems}</td><td>{b.webgpu}</td><td>{b.rower}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section id="fix" aria-labelledby="fix-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Fixes</span>
        <h2 id="fix-heading">If the check fails</h2>
      </div>

      <h3 id="fix-missing">The browser doesn't offer WebGPU</h3>
      <ol class="fix-steps">
        <li>Update the browser. In Chrome open <code>chrome://settings/help</code>, in Edge <code>edge://settings/help</code>; both update themselves there. Then relaunch.</li>
        <li>On an iPhone, iPad or Mac, update to iOS, iPadOS or macOS 26 so Safari 26 can run it.</li>
        <li>Still nothing? Use Chrome or Edge from the table above. Firefox on Linux doesn't have WebGPU yet.</li>
        <li>
          On Linux, Chrome turns WebGPU on only for some graphics chips. On others you can try it at your own risk: open
          <code>chrome://flags/#enable-unsafe-webgpu</code>, set <strong>Unsafe WebGPU Support</strong> to Enabled and relaunch.
        </li>
      </ol>

      <h3 id="fix-no-adapter">No graphics chip answered</h3>
      <ol class="fix-steps">
        <li>
          Turn graphics acceleration on. Chrome: Settings, System, <strong>Use graphics acceleration when available</strong>
          (<code>chrome://settings/system</code>). Edge: Settings, System and performance, the same switch. Relaunch the browser.
        </li>
        <li>
          Open <code>chrome://gpu</code> (or <code>edge://gpu</code>). Under Graphics Feature Status, WebGPU should read
          <strong>Hardware accelerated</strong>. "Disabled" or "Software only" means the browser has blocked your graphics driver.
        </li>
        <li>Update the graphics driver: through Windows Update, or from the Intel, AMD or NVIDIA website. On a Mac or Chromebook, update the system.</li>
        <li>In Firefox, <code>about:support</code> shows the same under Graphics.</li>
      </ol>

      <h3 id="fix-software">Only software graphics</h3>
      <ol class="fix-steps">
        <li>Over a remote desktop or in a virtual machine the browser can't reach the real graphics chip. Open VirtualRow on the computer itself.</li>
        <li>
          On Windows, "Microsoft Basic Render Driver" means no graphics driver is installed. Install the driver for your chip, then
          check again.
        </li>
        <li>If <code>chrome://gpu</code> still says "Software only", graphics acceleration is off: see the steps just above.</li>
      </ol>

      <h3 id="two-chips">A laptop with two graphics chips</h3>
      <p>
        Many laptops have a small chip built into the processor and a faster separate one. On Windows, open Settings, System, Display,
        Graphics, pick your browser and choose <strong>High performance</strong>, then relaunch it. Auto checks the device again when the
        browser moves to the other chip.
      </p>
    </div>
  </section>

  <section id="elsewhere" class="alt" aria-labelledby="elsewhere-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">More</span>
        <h2 id="elsewhere-heading">Rowing on a phone or tablet</h2>
      </div>
      <p>
        Android phones and tablets with Chrome can row and pair a rower. iPhones and iPads can draw the river with iOS 26, but no browser
        there has Web Bluetooth, so they can't connect your rower. <a href="{SITE_ROOT}devices.html">The device guide</a> shows which
        graphics tier phones, tablets and laptops from 2020 on start at.
      </p>
    </div>
  </section>
</SiteShell>

<style>
  .check-box { border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 12px; padding: 1rem 1.25rem; line-height: 1.5; }
  .check-box p { margin: 0.4rem 0; }
  :global(.check-box[data-state='ok']) { border-color: rgba(80, 200, 120, 0.6); }
  :global(.check-box[data-state='missing']),
  :global(.check-box[data-state='no-adapter']),
  :global(.check-box[data-state='software']) { border-color: rgba(240, 120, 90, 0.6); }
  .table-scroll { overflow-x: auto; }
  .browser-table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
  .browser-table th, .browser-table td { text-align: left; padding: 0.45rem 0.6rem; border-bottom: 1px solid rgba(255, 255, 255, 0.1); vertical-align: top; }
  .fix-steps { padding-left: 1.25rem; line-height: 1.6; display: flex; flex-direction: column; gap: 0.4rem; margin-bottom: 1.5rem; }
  #fix h3, #fix h3 + * { scroll-margin-top: 5rem; }
  #fix h3 { margin: 1.5rem 0 0.5rem; }
</style>
