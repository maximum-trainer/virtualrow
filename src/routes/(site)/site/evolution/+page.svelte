<!-- #1257: then-and-now strip, then one section per era. Source: docs/evolution/milestones.json. -->
<script lang="ts">
  import SiteShell from '../../../../lib/site/SiteShell.svelte';
  import { SITE_ROOT, inlineHtml } from '../../../../lib/site/siteContent';

  let { data } = $props();
  const c = $derived(data.content);
  const m = $derived(data.milestones);
  const last = $derived(data.compare[data.compare.length - 1]);
  const firstEra = $derived(data.eras[0]);
  const ISSUES = 'https://github.com/maximum-trainer/virtualrow/issues/';
</script>

{#snippet shot(s: { file: string; alt: string; label?: string; width: number; height: number })}
  <a class="shot" href="{SITE_ROOT}{s.file}" data-full-image>
    <img src="{SITE_ROOT}{s.file}" alt={s.alt} width={s.width} height={s.height} loading="lazy" decoding="async" />
    {#if s.label}<span>{s.label}</span>{/if}
  </a>
{/snippet}

<SiteShell
  title="{m.title} · VirtualRow"
  description={m.description}
  canonical={new URL('evolution.html', c.site.canonical).href}
  socialImage="{SITE_ROOT}{last?.file ?? ''}"
  socialImageAlt={last?.alt ?? ''}
  nav={[
    { href: SITE_ROOT, label: 'Home' },
    { href: '#compare', label: 'Then and now' },
    { href: '#timeline', label: 'Timeline' },
    { href: `${SITE_ROOT}changelog.html`, label: 'Change log' },
  ]}
  footerLinks={c.footer.links}
  support={{ href: c.site.supportUrl, label: c.site.supportLabel }}
  modal
>
  <section class="hero" aria-labelledby="evo-heading">
    <div class="wrap">
      <span class="badge">{(firstEra?.dates ?? '').split(/[–-]/)[0]?.trim()} → today</span>
      <h1 id="evo-heading">{m.title}</h1>
      <p class="sub">{@html inlineHtml(m.intro)}</p>
    </div>
  </section>
  <section id="compare" aria-labelledby="compare-heading">
    <div class="wrap">
      <div class="head"><h2 id="compare-heading">{m.compare.title}</h2></div>
      <ul class="compare">
        {#each data.compare as s (s.file)}<li>{@render shot(s)}</li>{/each}
      </ul>
    </div>
  </section>
  <section id="timeline" class="alt" aria-label="Timeline">
    <div class="wrap">
      {#each data.eras as e (e.id)}
        <article class="era" id={e.id} aria-labelledby="era-{e.id}">
          <div><p class="when">{e.dates}</p></div>
          <div>
            <h2 id="era-{e.id}">{e.name}</h2>
            <p class="headline">{@html inlineHtml(e.headline)}</p>
            <ul class="feat">
              {#each e.features as f, i (i)}<li>{@html inlineHtml(f)}</li>{/each}
            </ul>
            <p class="refs">
              Issues and pull requests:
              {#each e.links as n, i (n)}{#if i > 0},
                {/if}<a href="{ISSUES}{n}" rel="noopener noreferrer">#{n}</a>{/each}
            </p>
            <ul class="shots">
              {#each e.shots as s (s.file)}<li>{@render shot(s)}</li>{/each}
            </ul>
          </div>
        </article>
      {/each}
    </div>
  </section>
  <section class="cta" aria-labelledby="evo-cta">
    <div class="wrap">
      <h2 id="evo-cta">{c.cta.title}</h2>
      <div class="ctas">
        <a class="btn btn-primary" href="{SITE_ROOT}app/">{c.cta.primary.label}</a>
        <a class="btn btn-ghost" href="{SITE_ROOT}changelog.html">Read the change log</a>
      </div>
    </div>
  </section>
</SiteShell>
