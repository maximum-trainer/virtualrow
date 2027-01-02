<!-- #1674 FR13: how to add a training plan. Facts come from the parser's own constants. -->
<script lang="ts">
  import SiteShell from '../../../../lib/site/SiteShell.svelte';
  import { SITE_ROOT } from '../../../../lib/site/siteContent';
  import { CONTRIBUTING_URL, FORMAT_FACTS as F, PLANS_CHECK_COMMAND, PLANS_REPO_URL, TRAINING_PLANS_DIR } from '../../../../lib/site/trainingPlansDoc';

  let { data } = $props();
  const c = $derived(data.content);
</script>

<SiteShell
  title="Add a training plan · VirtualRow"
  description="How to write a VirtualRow training plan: the plain-text .plan format, a worked example and how to send it in."
  canonical={new URL('training-plans.html', c.site.canonical).href}
  socialImage={c.site.socialImage}
  socialImageAlt={c.site.socialImageAlt}
  nav={[
    { href: SITE_ROOT, label: 'Home' },
    { href: `${SITE_ROOT}developers.html`, label: 'Developers' },
    { href: c.site.repoUrl, label: 'GitHub' },
  ]}
  footerLinks={c.footer.links}
  support={{ href: c.site.supportUrl, label: c.site.supportLabel }}
>
  <section class="hero" aria-labelledby="plans-heading">
    <div class="wrap">
      <span class="badge">Training plans</span>
      <h1 id="plans-heading">Add a training plan</h1>
      <p class="sub">
        VirtualRow's training plans are plain-text files in their own GitHub repository,
        <a href={PLANS_REPO_URL} rel="noopener noreferrer">virtualrow-training-plans</a>, one file per plan.
        Rowers pick one on the Training tab by distance and experience, and it goes onto their intervals.icu calendar.
        Anyone can write a new one in a text editor and send it in: the
        <a href={CONTRIBUTING_URL} rel="noopener noreferrer">contribution guide</a> has every step.
      </p>
    </div>
  </section>

  <section id="steps" aria-labelledby="steps-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">How</span>
        <h2 id="steps-heading">Four steps</h2>
      </div>
      <ol class="plan-steps" data-testid="plan-howto-steps">
        <li>Fork <a href={PLANS_REPO_URL} rel="noopener noreferrer">the training-plans repository</a> on GitHub, or edit in the browser.</li>
        <li>Add a file <code>{TRAINING_PLANS_DIR}/&lt;id&gt;.plan</code>. The file name is the plan's <code>id</code>.</li>
        <li>Check it: <code>{PLANS_CHECK_COMMAND}</code>. Every problem is reported with its file and line.</li>
        <li>Open a pull request into the <code>dev</code> branch. Once merged it appears on the dev app's Training tab, and on everyone's after promotion to <code>main</code>.</li>
      </ol>
    </div>
  </section>

  <section id="example" class="alt" aria-labelledby="example-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Example</span>
        <h2 id="example-heading">A one-week plan</h2>
        <p class="intro">A complete file, <code>{TRAINING_PLANS_DIR}/2k-starter-week.plan</code>. Copying an existing plan is the quickest start.</p>
      </div>
      <pre class="plan-example" data-testid="plan-example"><code>{data.example}</code></pre>
    </div>
  </section>

  <section id="format" aria-labelledby="format-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Format</span>
        <h2 id="format-heading">The .plan format</h2>
      </div>
      <h3>Header</h3>
      <p>One <code>key: value</code> per line, all required:</p>
      <ul data-testid="plan-format-header">
        <li><code>id</code>: lower-case words joined by <code>-</code>, the same as the file name.</li>
        <li><code>name</code>: what rowers see on the card.</li>
        <li><code>distance</code>: one of {#each F.distances as d, i (d.value)}{i > 0 ? ', ' : ''}<code>{d.value}</code> ({d.label}){/each}.</li>
        <li><code>level</code>: one of {#each F.levels as l, i (l.value)}{i > 0 ? ', ' : ''}<code>{l.value}</code>{/each}.</li>
        <li><code>weeks</code> and <code>sessions-per-week</code>: whole numbers. The file must have exactly that many weeks, each with that many sessions.</li>
        <li><code>description</code>: one sentence.</li>
      </ul>
      <h3>Weeks and sessions</h3>
      <p><code># Week 1</code> starts a week, <code>## Session 1: Steady state</code> a session in it, numbered in order. The rower's chosen weekdays decide which day each session lands on.</p>
      <h3>Steps</h3>
      <p>One step per line: <code>- &lt;length&gt; &lt;kind&gt; [targets]</code>, for example <code>- 20m work @20-22spm Z2 pace +18</code>.</p>
      <ul data-testid="plan-format-steps">
        <li>Length: <code>10m</code> (minutes), <code>90s</code>, <code>1m30s</code>, <code>1h</code>, or a distance: <code>500mtr</code>, <code>2km</code>.</li>
        <li>Kind: {#each F.kinds as k, i (k)}{i > 0 ? ', ' : ''}<code>{k}</code>{/each}.</li>
        <li>Stroke rate: <code>@20-22spm</code> or <code>@20spm</code>, within {F.rate.min}–{F.rate.max}.</li>
        <li>Heart-rate zone: <code>Z2</code> or <code>Z2-Z3</code>, Z{F.zones.min} to Z{F.zones.max}, using each rower's intervals.icu zones.</li>
        <li>Pace, against the rower's 2 km split: <code>pace 2k</code>, <code>pace +8</code> (8 s/500 m slower), <code>pace -2</code>, or a band <code>pace +6..+10</code>, within ±{F.paceLimit} s.</li>
        <li>Every <code>work</code> and <code>rest</code> step needs at least one target. Give all three where you can: each rower chooses which ones to use.</li>
        <li>Repeats: a line <code>4x</code>, then the repeated steps indented under it. <code>//</code> starts a comment.</li>
      </ul>
      <p>Keep the weekly volume rising gently: the check rejects a week more than 30% bigger than any week before it.</p>
    </div>
  </section>
</SiteShell>

<style>
  .plan-steps { margin: 0; padding-left: 1.25rem; display: flex; flex-direction: column; gap: 0.5rem; line-height: 1.5; }
  .plan-example {
    margin: 0;
    padding: 1rem;
    overflow-x: auto;
    border-radius: 10px;
    background: #0f1b24;
    color: #e6eef3;
    font-size: 0.85rem;
    line-height: 1.45;
  }
  #format h3 { margin: 1.25rem 0 0.35rem; }
  #format ul { padding-left: 1.25rem; line-height: 1.6; }
</style>
