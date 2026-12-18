<!--
  Page frame of the marketing site (#1258 D1-b): head meta, header, footer and
  the inline scripts. Rendered only at prerender time (`csr = false`).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { FAVICON_HREF, LOGO_SVG, MODAL_JS } from './siteStatic';
  import { SITE_ROOT, isExternal, type Link } from './siteContent';

  interface Props {
    title: string;
    description: string;
    canonical: string;
    socialImage: string;
    socialImageAlt: string;
    nav: readonly Link[];
    footerLinks: readonly Link[];
    /** #1395 — "Buy me a coffee", from `site.supportUrl` in content.json. */
    support: Link;
    modal?: boolean;
    extraScript?: string;
    children: Snippet;
  }

  let {
    title,
    description,
    canonical,
    socialImage,
    socialImageAlt,
    nav,
    footerLinks,
    support,
    modal = false,
    extraScript = '',
    children,
  }: Props = $props();

  const socialUrl = $derived(new URL(socialImage, canonical).href);
  const scripts = $derived(
    [modal ? MODAL_JS : '', extraScript].filter(Boolean).map((js) => `<script>${js}</` + 'script>').join(''),
  );
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <meta name="theme-color" content="#0b1220" />
  <link rel="icon" href={FAVICON_HREF} />
  <link rel="canonical" href={canonical} />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="VirtualRow" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={canonical} />
  <meta property="og:image" content={socialUrl} />
  <meta property="og:image:alt" content={socialImageAlt} />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content={title} />
  <meta name="twitter:description" content={description} />
  <meta name="twitter:image" content={socialUrl} />
  <meta name="twitter:image:alt" content={socialImageAlt} />
</svelte:head>

<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <a class="logo" href={SITE_ROOT} aria-label="VirtualRow home">{@html LOGO_SVG}VirtualRow</a>
  <nav aria-label="Site">
    <ul>
      {#each nav as n (n.href)}
        <li><a href={n.href}>{n.label}</a></li>
      {/each}
    </ul>
  </nav>
  <a class="btn btn-primary" href="{SITE_ROOT}app/">Row now</a>
</header>
<main id="main">
  {@render children()}
</main>
{#if modal}
  <div class="modal" id="modal" role="dialog" aria-modal="true" aria-label="Enlarged screenshot">
    <button type="button" aria-label="Close">×</button><img alt="" />
  </div>
{/if}
<footer>
  <div class="wrap">
    <span>© VirtualRow contributors · MIT licence</span>
    <ul>
      {#each footerLinks as l (l.href)}
        <li>
          {#if isExternal(l.href)}
            <a href={l.href} rel="noopener noreferrer">{l.label}</a>
          {:else}
            <a href={l.href}>{l.label}</a>
          {/if}
        </li>
      {/each}
      <li><a href={support.href} target="_blank" rel="noopener">{support.label}</a></li>
    </ul>
  </div>
</footer>
{@html scripts}
