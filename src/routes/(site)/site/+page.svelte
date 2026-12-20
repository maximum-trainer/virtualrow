<!--
  #1258: the marketing landing page. Copy: docs/site/content.json. Section
  order (AC1): hero → features → how it works → racing (#1444) → your routes → gallery →
  requirements & FAQ → CTA.
-->
<script lang="ts">
  import SiteShell from '../../../lib/site/SiteShell.svelte';
  import { ICONS, LEGACY_ANCHORS_JS } from '../../../lib/site/siteStatic';
  import { SITE_ROOT, inlineHtml, webpSrcset } from '../../../lib/site/siteContent';

  let { data } = $props();
  const c = $derived(data.content);
  const src = (file: string): string => `${SITE_ROOT}${file}`;
</script>

<SiteShell
  title={c.site.title}
  description={c.site.description}
  canonical={c.site.canonical}
  socialImage={c.site.socialImage}
  socialImageAlt={c.site.socialImageAlt}
  nav={c.nav}
  footerLinks={c.footer.links}
  support={{ href: c.site.supportUrl, label: c.site.supportLabel }}
  modal
  extraScript={LEGACY_ANCHORS_JS}
>
  <section class="hero" id="home" aria-labelledby="hero-heading">
    <div class="wrap">
      <span class="badge">{c.hero.badge}</span>
      <h1 id="hero-heading">{@html c.hero.headline}</h1>
      <p class="sub">{@html inlineHtml(c.hero.sub)}</p>
      <div class="ctas">
        <a class="btn btn-primary" href={c.hero.primary.href}>{c.hero.primary.label}</a>
        <a class="btn btn-ghost" href={c.hero.secondary.href}>{c.hero.secondary.label}</a>
      </div>
      <p class="note">{c.hero.note}</p>
      <div class="hero-screenshot">
        <picture>
          <source type="image/webp" srcset={webpSrcset(data.hero.file)} sizes="(max-width: 1100px) 100vw, 1100px" />
          <img
            src={src(data.hero.file)}
            alt={data.hero.alt}
            width={data.hero.width}
            height={data.hero.height}
            loading="eager"
            fetchpriority="high"
          />
        </picture>
      </div>
    </div>
  </section>

  <section id="features" aria-labelledby="features-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">{c.features.label}</span>
        <h2 id="features-heading">{c.features.title}</h2>
        <p class="intro">{@html inlineHtml(c.features.intro)}</p>
      </div>
      <ul class="cards">
        {#each c.features.cards as f (f.title)}
          <li class="card">
            <div class="ico" aria-hidden="true"><svg viewBox="0 0 24 24">{@html ICONS[f.icon] ?? ''}</svg></div>
            <h3>{f.title}{#if f.tag}<span class="tag">{f.tag}</span>{/if}</h3>
            <p>{@html inlineHtml(f.body)}</p>
          </li>
        {/each}
      </ul>
    </div>
  </section>

  <section id="how-it-works" class="alt" aria-labelledby="how-heading">
    <div class="wrap">
      <div class="head"><span class="label">{c.how.label}</span><h2 id="how-heading">{c.how.title}</h2></div>
      <ol class="steps">
        {#each c.how.steps as s (s.title)}
          <li><h3>{s.title}</h3><p>{@html inlineHtml(s.body)}</p></li>
        {/each}
      </ol>
    </div>
  </section>

  <section id="racing" aria-labelledby="racing-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">{c.race.label}</span>
        <h2 id="racing-heading">{c.race.title}</h2>
        <p class="intro">{@html inlineHtml(c.race.intro)}</p>
      </div>
      <ol class="steps">
        {#each c.race.steps as s (s.title)}
          <li><h3>{s.title}</h3><p>{@html inlineHtml(s.body)}</p></li>
        {/each}
      </ol>
    </div>
  </section>

  <section id="your-routes" class="alt" aria-labelledby="routes-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">{c.routes.label}</span>
        <h2 id="routes-heading">{c.routes.title}</h2>
        <p class="intro">{@html inlineHtml(c.routes.intro)}</p>
      </div>
      <div class="paths">
        {#each c.routes.paths as p (p.title)}
          <div class="path">
            <h3>{p.title}</h3>
            <ol>
              {#each p.steps as step, i (i)}
                <li>{@html inlineHtml(step)}</li>
              {/each}
            </ol>
          </div>
        {/each}
      </div>
      <p class="credit">{@html inlineHtml(c.routes.credit)}</p>
    </div>
  </section>

  <section id="gallery" aria-labelledby="gallery-heading">
    <div class="wrap">
      <div class="head">
        <span class="label">{c.gallery.label}</span>
        <h2 id="gallery-heading">{c.gallery.title}</h2>
        <p class="intro">{@html inlineHtml(c.gallery.intro)}</p>
      </div>
      <ul class="gallery">
        {#each data.gallery as s (s.file)}
          <li>
            <a class="shot" href={src(s.file)} data-full-image>
              <picture>
                <source
                  type="image/webp"
                  srcset={webpSrcset(s.file)}
                  sizes="(max-width: 600px) 100vw, (max-width: 980px) 50vw, 380px"
                />
                <img src={src(s.file)} alt={s.alt} width={s.width} height={s.height} loading="lazy" decoding="async" />
              </picture>
              <span>{s.caption}</span>
            </a>
          </li>
        {/each}
      </ul>
    </div>
  </section>

  <section id="faq" class="alt" aria-labelledby="faq-heading">
    <div class="wrap">
      <div class="head"><span class="label">{c.faq.label}</span><h2 id="faq-heading">{c.faq.title}</h2></div>
      <h3 class="reqs-title">{c.faq.requirements.title}</h3>
      <ul class="reqs">
        {#each c.faq.requirements.items as r (r.title)}
          <li><h3>{r.title}</h3><p>{@html inlineHtml(r.body)}</p></li>
        {/each}
      </ul>
      <div class="faq">
        {#each c.faq.items as f (f.q)}
          <details><summary>{f.q}</summary><p>{@html inlineHtml(f.a)}</p></details>
        {/each}
      </div>
    </div>
  </section>

  <section id="cta" class="cta" aria-labelledby="cta-heading">
    <div class="wrap">
      <h2 id="cta-heading">{c.cta.title}</h2>
      <p class="intro cta-intro">{@html inlineHtml(c.cta.body)}</p>
      <div class="ctas">
        <a class="btn btn-primary" href={c.cta.primary.href}>{c.cta.primary.label}</a>
        <a class="btn btn-ghost" href={c.cta.secondary.href}>{c.cta.secondary.label}</a>
        <a class="btn btn-coffee" href={c.site.supportUrl} target="_blank" rel="noopener">{c.site.supportLabel}</a>
      </div>
    </div>
  </section>
</SiteShell>
