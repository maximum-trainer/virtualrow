<!-- #1258 FR2: the tech stack and engineering docs, moved off the landing page. -->
<script lang="ts">
  import SiteShell from '../../../../lib/site/SiteShell.svelte';
  import { SITE_ROOT, inlineHtml, isExternal } from '../../../../lib/site/siteContent';

  let { data } = $props();
  const c = $derived(data.content);
  const d = $derived(c.developers);
</script>

<SiteShell
  title="{d.title} · VirtualRow"
  description={d.description}
  canonical={new URL('developers.html', c.site.canonical).href}
  socialImage={c.site.socialImage}
  socialImageAlt={c.site.socialImageAlt}
  nav={[
    { href: SITE_ROOT, label: 'Home' },
    { href: `${SITE_ROOT}evolution.html`, label: 'How it grew' },
    { href: `${SITE_ROOT}changelog.html`, label: 'Change log' },
    { href: c.site.repoUrl, label: 'GitHub' },
  ]}
  footerLinks={c.footer.links}
  support={{ href: c.site.supportUrl, label: c.site.supportLabel }}
>
  <section class="hero" aria-labelledby="dev-heading">
    <div class="wrap">
      <span class="badge">Open source · MIT</span>
      <h1 id="dev-heading">{d.title}</h1>
      <p class="sub">{@html inlineHtml(d.intro)}</p>
    </div>
  </section>
  <section id="tech" aria-labelledby="tech-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Stack</span>
        <h2 id="tech-heading">{d.stackTitle}</h2>
        <p class="intro">{@html inlineHtml(d.stackBody)}</p>
      </div>
      <ul class="pills">
        {#each d.stack as s (s)}<li>{s}</li>{/each}
      </ul>
    </div>
  </section>
  <section id="docs" class="alt" aria-labelledby="docs-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">Dive deeper</span>
        <h2 id="docs-heading">{d.docsTitle}</h2>
        <p class="intro">{@html inlineHtml(d.docsBody)}</p>
      </div>
      <ul class="docs">
        {#each d.docs as x (x.href)}
          <li>
            <a href={x.href} rel={isExternal(x.href) ? 'noopener noreferrer' : undefined}>
              <h3>{@html x.title}</h3>
              <p>{@html inlineHtml(x.body)}</p>
            </a>
          </li>
        {/each}
      </ul>
    </div>
  </section>
</SiteShell>
