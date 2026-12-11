#!/usr/bin/env node
// Builds the marketing site under docs/ from committed sources (#1258 FR4, #1257).
//
//   docs/site/content.json        → docs/index.html (landing) + docs/developers.html
//   docs/evolution/milestones.json → docs/evolution.html ("How VirtualRow grew")
//
// Facts the code owns are read from the code, never typed into the copy
// (#1258 AC5): the quality tiers (`KNOWN_TIERS`), the demo route's name and
// length (`src/data/demoRouteCoordinates.ts`) and the size of the rownative
// catalogue (`public/assets/rownative/rownative-index.json`). Image sizes come
// from each PNG's header, so width/height always match the file.
//
// Usage:
//   node scripts/build-site.mjs           write the three pages
//   node scripts/build-site.mjs --check   exit 1 if a committed page is stale
//   node scripts/build-site.mjs --images  also (re)make the WebP derivatives of
//                                         the gallery shots in docs/site/img/
//                                         (deploy-pages runs this after it
//                                         overlays freshly rendered shots)
//
// No framework and no runtime dependency (#1258 D1-a); `sharp` is used only by
// --images. The pages are self-contained: inline CSS, system fonts, no third
// party requests.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '..');
const REPO_URL = 'https://github.com/maximum-trainer/virtualrow';

/** Widths of the WebP derivatives made for every gallery shot. */
export const DERIVATIVE_WIDTHS = [640, 1280];

// ─── Facts from the code ──────────────────────────────────────────────────

/** Read the facts the page quotes from the code and data they live in. */
export function readFacts(root = REPO_ROOT) {
  const shadow = readFileSync(join(root, 'src/lib/renderer/engine/shadowConfig.ts'), 'utf8');
  const tierBlock = /KNOWN_TIERS[^=]*=\s*\[([^\]]*)\]/.exec(shadow)?.[1];
  if (!tierBlock) throw new Error('build-site: KNOWN_TIERS not found in shadowConfig.ts');
  const tiers = [...tierBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);

  const demo = readFileSync(join(root, 'src/data/demoRouteCoordinates.ts'), 'utf8');
  const demoName = /DEMO_ROUTE_NAME\s*=\s*["']([^"']+)["']/.exec(demo)?.[1];
  const demoMeters = Number(/DEMO_ROUTE_RN_DISTANCE_M\s*=\s*(\d+)/.exec(demo)?.[1]);
  if (!demoName || !demoMeters) throw new Error('build-site: demo route name/distance not found');

  const catalogue = JSON.parse(
    readFileSync(join(root, 'public/assets/rownative/rownative-index.json'), 'utf8'),
  );
  const countries = new Set(catalogue.map((c) => c.country).filter(Boolean));

  const shots = readFileSync(join(root, 'playwright/visual/marketing-shots.ts'), 'utf8');
  const marketingShots = [...shots.matchAll(/file:\s*'([^']+\.png)'/g)].map((m) => m[1]);

  return {
    tiers,
    // "Charles River - DeWolfe to Soldiers Field Rev F" → "Charles River":
    // the rownative name before its section qualifier.
    demoRouteName: demoName.split(' - ')[0].trim(),
    demoRouteFullName: demoName,
    demoRouteKm: (demoMeters / 1000).toFixed(1),
    courseCount: catalogue.length,
    courseCountries: countries.size,
    marketingShots,
  };
}

const TIER_LABEL = { basic: 'basic', low: 'low', medium: 'medium', high: 'high', 'extra-high': 'extra-high' };

function placeholders(facts) {
  return {
    demoRouteName: facts.demoRouteName,
    demoRouteKm: facts.demoRouteKm,
    courseCount: String(facts.courseCount),
    courseCountries: String(facts.courseCountries),
    tierCount: String(facts.tiers.length),
    tierList: facts.tiers.map((t) => TIER_LABEL[t] ?? t).join(', '),
  };
}

/** Fill `{name}` placeholders; an unknown one is a build error, not silent text. */
export function fill(text, values) {
  return String(text).replace(/\{([a-zA-Z]+)\}/g, (whole, key) => {
    if (!(key in values)) throw new Error(`build-site: unknown placeholder ${whole}`);
    return values[key];
  });
}

/** Deep-fill every string in a content tree. */
function fillAll(node, values) {
  if (typeof node === 'string') return fill(node, values);
  if (Array.isArray(node)) return node.map((n) => fillAll(n, values));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = k === '$comment' ? v : fillAll(v, values);
    return out;
  }
  return node;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

/** Width and height from a PNG's IHDR, without decoding it. */
export function pngSize(file) {
  const head = readFileSync(file).subarray(0, 24);
  if (head.subarray(0, 8).toString('binary') !== '\x89PNG\r\n\x1a\n') {
    throw new Error(`build-site: ${file} is not a PNG`);
  }
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const isExternal = (href) => /^https?:\/\//.test(href);
const linkAttrs = (href) => (isExternal(href) ? ' rel="noopener noreferrer"' : '');
/** Content strings may hold inline HTML (links, <code>); give external links rel. */
const html = (s) => String(s).replace(/<a href="(https?:\/\/[^"]+)">/g, '<a href="$1" rel="noopener noreferrer">');

const LOGO = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true"><rect width="28" height="28" rx="8" fill="#2474d9"/><path d="M8 20L20 8" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><ellipse cx="20.5" cy="7.5" rx="3.5" ry="2" transform="rotate(-45 20.5 7.5)" fill="#4a9bff"/><circle cx="8" cy="20" r="1.8" fill="#fff"/></svg>`;

const ICONS = {
  water: '<path d="M2 16c2 0 2-1.5 4-1.5S8 16 10 16s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><path d="M2 20c2 0 2-1.5 4-1.5S8 20 10 20s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><path d="M5 12l7-8 7 8"/>',
  bluetooth: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
  map: '<path d="M9 3 3 5v16l6-2 6 2 6-2V3l-6 2-6-2Z"/><path d="M9 3v16M15 5v16"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  flag: '<path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/><path d="M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/>',
};

const CSS = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;background:#0b1220;color:#e8f0fa;line-height:1.6;-webkit-font-smoothing:antialiased;font-size:16px}
img{max-width:100%;display:block}
a{color:#7cb8ff}
a:focus-visible,button:focus-visible{outline:3px solid #7cb8ff;outline-offset:3px;border-radius:4px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em;background:#16202e;padding:.05em .35em;border-radius:4px}
:root{--blue:#2474d9;--blue-light:#4a9bff;--teal:#1ec8c8;--s1:#111927;--s2:#16202e;--s3:#1e2d40;--border:rgba(255,255,255,.09);--muted:#a3b6cc;--r:14px}
.skip{position:absolute;left:-9999px}.skip:focus{left:1rem;top:1rem;z-index:200;background:#fff;color:#0b1220;padding:.5rem 1rem;border-radius:8px}
.top{position:sticky;top:0;z-index:100;display:flex;align-items:center;gap:1.5rem;padding:0 clamp(1rem,4vw,3rem);min-height:64px;background:rgba(11,18,32,.92);backdrop-filter:blur(12px);border-bottom:1px solid var(--border)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;font-size:1.15rem;color:#fff;text-decoration:none;margin-right:auto}
.top ul{display:flex;gap:1.4rem;list-style:none}
.top ul a{color:var(--muted);text-decoration:none;font-size:.9rem;font-weight:500}
.top ul a:hover{color:#fff}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:48px;padding:.75rem 1.5rem;border-radius:999px;font-weight:700;text-decoration:none;font-size:1rem;transition:transform .15s ease,background .15s ease}
.btn:hover{transform:translateY(-1px)}
.btn-primary{background:var(--blue);color:#fff;box-shadow:0 8px 30px rgba(36,116,217,.35)}
.btn-primary:hover{background:#1d63bb}
.btn-ghost{border:1px solid rgba(255,255,255,.25);color:#fff}
.btn-ghost:hover{background:rgba(255,255,255,.06)}
.top .btn{min-height:40px;padding:.45rem 1.1rem;font-size:.9rem}
.wrap{max-width:1160px;margin:0 auto;padding:0 clamp(1rem,4vw,2rem)}
section{padding:clamp(3.5rem,8vw,6rem) 0;scroll-margin-top:64px}
.label{display:inline-block;font-size:.78rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--teal);margin-bottom:.6rem}
h1,h2,h3{color:#fff;letter-spacing:-.02em;line-height:1.15}
h2{font-size:clamp(1.7rem,4vw,2.5rem);font-weight:800}
h3{font-size:1.15rem;font-weight:700}
.intro{color:var(--muted);max-width:62ch;margin-top:.8rem;font-size:1.05rem}
.head{text-align:center;margin-bottom:2.5rem}.head .intro{margin-left:auto;margin-right:auto}
.hero{text-align:center;padding-top:clamp(3rem,8vw,5.5rem);background:radial-gradient(ellipse 80% 60% at 50% 0%,rgba(36,116,217,.28),transparent 70%)}
.badge{display:inline-block;font-size:.82rem;font-weight:600;color:#cfe2ff;border:1px solid rgba(74,155,255,.4);background:rgba(36,116,217,.14);border-radius:999px;padding:.3rem .9rem;margin-bottom:1.2rem}
.hero h1{font-size:clamp(2.1rem,6.5vw,4rem);font-weight:900;letter-spacing:-.035em}
.hero .sub{color:#c3d3e6;max-width:60ch;margin:1.1rem auto 0;font-size:clamp(1rem,2.2vw,1.2rem)}
.ctas{display:flex;flex-wrap:wrap;gap:.8rem;justify-content:center;margin-top:1.8rem}
.note{color:var(--muted);font-size:.9rem;margin-top:.8rem}
.hero-screenshot{margin:2.5rem auto 0;max-width:1100px;border-radius:var(--r);overflow:hidden;border:1px solid var(--border);box-shadow:0 30px 80px rgba(0,0,0,.55)}
.hero-screenshot img { width: 100%; height: auto; }
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:1.2rem;list-style:none}
.card{background:var(--s1);border:1px solid var(--border);border-radius:var(--r);padding:1.5rem}
.card .ico{width:44px;height:44px;border-radius:12px;background:rgba(36,116,217,.16);display:grid;place-items:center;margin-bottom:1rem}
.card .ico svg{width:24px;height:24px;fill:none;stroke:#7cb8ff;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.card p{color:var(--muted);margin-top:.5rem}
.tag{display:inline-block;margin-left:.5rem;font-size:.72rem;font-weight:700;vertical-align:middle;color:#0b1220;background:#f2c14e;border-radius:999px;padding:.1rem .55rem;letter-spacing:0}
.steps{display:grid;grid-template-columns:repeat(4,1fr);gap:1.2rem;list-style:none;counter-reset:s}
.steps li{counter-increment:s;background:var(--s1);border:1px solid var(--border);border-radius:var(--r);padding:1.5rem}
.steps li::before{content:counter(s);display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--blue);color:#fff;font-weight:800;margin-bottom:.9rem}
.steps p{color:var(--muted);margin-top:.4rem}
.alt{background:var(--s1);border-top:1px solid var(--border);border-bottom:1px solid var(--border)}
.paths{display:grid;grid-template-columns:1fr 1fr;gap:1.2rem}
.path{background:var(--s2);border:1px solid var(--border);border-radius:var(--r);padding:1.6rem}
.path ol{margin:1rem 0 0 1.2rem;color:#c3d3e6}
.path li{margin-bottom:.6rem;padding-left:.3rem}
.credit{color:var(--muted);font-size:.9rem;margin-top:1.5rem;text-align:center}
.gallery{display:grid;grid-template-columns:repeat(3,1fr);gap:1rem;list-style:none}
.shot{display:block;text-decoration:none;color:#fff;border-radius:var(--r);overflow:hidden;border:1px solid var(--border);background:var(--s1)}
.shot img{width:100%;height:auto}
.gallery .shot img,.compare .shot img{aspect-ratio:16/10;object-fit:cover}
.shot span{display:block;padding:.6rem .9rem;font-size:.9rem;font-weight:600}
.faq{max-width:820px;margin:0 auto}
.faq details{background:var(--s1);border:1px solid var(--border);border-radius:var(--r);padding:1rem 1.3rem;margin-bottom:.8rem}
.faq summary{cursor:pointer;font-weight:700;color:#fff;min-height:28px}
.faq details p{color:#c3d3e6;margin-top:.6rem}
.cta{text-align:center}
footer{border-top:1px solid var(--border);padding:2rem 0 3rem;color:var(--muted);font-size:.9rem}
footer .wrap{display:flex;flex-wrap:wrap;gap:1rem 2rem;align-items:center;justify-content:space-between}
footer ul{display:flex;flex-wrap:wrap;gap:.6rem 1.4rem;list-style:none}
footer a{color:var(--muted)}footer a:hover{color:#fff}
.modal{position:fixed;inset:0;z-index:300;display:none;align-items:center;justify-content:center;padding:2rem;background:rgba(4,8,16,.92)}
.modal.open{display:flex}
.modal img{max-width:min(1600px,100%);max-height:88vh;width:auto;height:auto;border-radius:10px}
.modal button{position:absolute;top:1rem;right:1rem;width:48px;height:48px;border-radius:50%;border:1px solid rgba(255,255,255,.3);background:#16202e;color:#fff;font-size:1.6rem;cursor:pointer}
.pills{display:flex;flex-wrap:wrap;gap:.6rem;justify-content:center;list-style:none}
.pills li{border:1px solid var(--border);background:var(--s2);border-radius:999px;padding:.4rem 1rem;font-size:.92rem}
.docs{display:grid;grid-template-columns:repeat(3,1fr);gap:1rem;list-style:none}
.docs a{display:block;height:100%;text-decoration:none;color:inherit;background:var(--s1);border:1px solid var(--border);border-radius:var(--r);padding:1.3rem}
.docs a:hover{border-color:rgba(74,155,255,.5)}
.docs p{color:var(--muted);margin-top:.4rem;font-size:.95rem}
.compare{display:grid;grid-template-columns:repeat(4,1fr);gap:.8rem;list-style:none}
.era{display:grid;grid-template-columns:220px 1fr;gap:2rem;padding:2.5rem 0;border-top:1px solid var(--border)}
.era .when{color:var(--teal);font-weight:700;font-size:.95rem}
.era h2{font-size:clamp(1.4rem,3vw,1.9rem);margin-top:.3rem}
.era .headline{color:#c3d3e6;font-size:1.08rem;margin-top:.5rem}
.era ul.feat{margin:1rem 0 0 1.2rem;color:#c3d3e6}
.era ul.feat li{margin-bottom:.35rem}
.era .refs{margin-top:.8rem;font-size:.9rem;color:var(--muted)}
.era .shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:.8rem;margin-top:1.2rem;list-style:none}
@media (max-width:980px){.cards,.docs,.gallery{grid-template-columns:1fr 1fr}.steps{grid-template-columns:1fr 1fr}.top ul{display:none}}
@media (max-width:700px){.paths{grid-template-columns:1fr}.compare{grid-template-columns:1fr 1fr}}
@media (max-width:600px){.cards,.docs,.gallery,.steps{grid-template-columns:1fr}.era{grid-template-columns:1fr;gap:.5rem}.top{gap:.8rem}.top .btn-ghost{display:none}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.btn{transition:none}.btn:hover{transform:none}}
`.trim();

const MODAL_JS = `(function(){var m=document.getElementById('modal');if(!m)return;var img=m.querySelector('img'),btn=m.querySelector('button'),last=null;
function close(){m.classList.remove('open');img.removeAttribute('src');document.body.style.overflow='';if(last)last.focus();}
document.querySelectorAll('[data-full-image]').forEach(function(a){a.addEventListener('click',function(e){if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();last=a;var t=a.querySelector('img');img.src=a.getAttribute('href');img.alt=t?t.alt:'';m.classList.add('open');document.body.style.overflow='hidden';btn.focus();});});
btn.addEventListener('click',close);m.addEventListener('click',function(e){if(e.target===m)close();});
document.addEventListener('keydown',function(e){if(!m.classList.contains('open'))return;if(e.key==='Escape')close();else if(e.key==='Tab'){e.preventDefault();btn.focus();}});})();`;

const MODAL_HTML = `<div class="modal" id="modal" role="dialog" aria-modal="true" aria-label="Enlarged screenshot"><button type="button" aria-label="Close">×</button><img alt="" /></div>`;

function page({ title, description, canonical, socialImage, socialImageAlt, body, nav, modal, extraScript = '' }) {
  const og = socialImage
    ? `
  <meta property="og:image" content="${esc(new URL(socialImage, canonical).href)}" />
  <meta property="og:image:alt" content="${esc(socialImageAlt ?? '')}" />
  <meta name="twitter:image" content="${esc(new URL(socialImage, canonical).href)}" />
  <meta name="twitter:image:alt" content="${esc(socialImageAlt ?? '')}" />`
    : '';
  return `<!DOCTYPE html>
<!-- Generated by scripts/build-site.mjs from docs/site/content.json and
     docs/evolution/milestones.json (#1258, #1257). Do not edit by hand:
     edit the source, then run \`npm run build:site\`. -->
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="theme-color" content="#0b1220" />
  <link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO.replace('aria-hidden="true"', 'xmlns="http://www.w3.org/2000/svg"'))}" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="VirtualRow" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />${og}
  <style>
${CSS}
  </style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <a class="logo" href="./" aria-label="VirtualRow home">${LOGO}VirtualRow</a>
  <nav aria-label="Site"><ul>
${nav.map((n) => `    <li><a href="${esc(n.href)}">${esc(n.label)}</a></li>`).join('\n')}
  </ul></nav>
  <a class="btn btn-primary" href="./app/">Row now</a>
</header>
<main id="main">
${body}
</main>
${modal ? MODAL_HTML : ''}
<footer>
  <div class="wrap">
    <span>© VirtualRow contributors · MIT licence</span>
    <ul>
${FOOTER_LINKS.map((l) => `      <li><a href="${esc(l.href)}"${linkAttrs(l.href)}>${esc(l.label)}</a></li>`).join('\n')}
    </ul>
  </div>
</footer>
${modal ? `<script>${MODAL_JS}</script>\n` : ''}${extraScript ? `<script>${extraScript}</script>\n` : ''}</body>
</html>
`;
}

let FOOTER_LINKS = [];

/** `<picture>` for a gallery shot: WebP derivatives first, the PNG as fallback. */
function picture(root, file, alt, { eager = false, sizes = '100vw' } = {}) {
  const { width, height } = pngSize(join(root, 'docs', file));
  const base = basename(file, '.png');
  const srcset = DERIVATIVE_WIDTHS.map((w) => `site/img/${base}-${w}.webp ${w}w`).join(', ');
  const loading = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" decoding="async"';
  return `<picture><source type="image/webp" srcset="${srcset}" sizes="${sizes}" /><img src="${esc(file)}" alt="${esc(alt)}" width="${width}" height="${height}" ${loading} /></picture>`;
}

// ─── Pages ────────────────────────────────────────────────────────────────

function landing(root, c) {
  const features = c.features.cards
    .map(
      (f) => `      <li class="card">
        <div class="ico" aria-hidden="true"><svg viewBox="0 0 24 24">${ICONS[f.icon] ?? ''}</svg></div>
        <h3>${esc(f.title)}${f.tag ? `<span class="tag">${esc(f.tag)}</span>` : ''}</h3>
        <p>${html(f.body)}</p>
      </li>`,
    )
    .join('\n');
  const steps = c.how.steps
    .map((s) => `      <li><h3>${esc(s.title)}</h3><p>${html(s.body)}</p></li>`)
    .join('\n');
  const paths = c.routes.paths
    .map(
      (p) => `      <div class="path">
        <h3>${esc(p.title)}</h3>
        <ol>
${p.steps.map((s) => `          <li>${html(s)}</li>`).join('\n')}
        </ol>
      </div>`,
    )
    .join('\n');
  const shots = c.gallery.shots
    .map(
      (s) => `      <li><a class="shot" href="${esc(s.file)}" data-full-image>${picture(root, s.file, s.alt, {
        sizes: '(max-width: 600px) 100vw, (max-width: 980px) 50vw, 380px',
      })}<span>${esc(s.caption)}</span></a></li>`,
    )
    .join('\n');
  const faq = c.faq.items
    .map((f) => `      <details><summary>${esc(f.q)}</summary><p>${html(f.a)}</p></details>`)
    .join('\n');

  const body = `<section class="hero" id="home" aria-labelledby="hero-heading">
  <div class="wrap">
    <span class="badge">${esc(c.hero.badge)}</span>
    <h1 id="hero-heading">${c.hero.headline}</h1>
    <p class="sub">${html(c.hero.sub)}</p>
    <div class="ctas">
      <a class="btn btn-primary" href="${esc(c.hero.primary.href)}">${esc(c.hero.primary.label)}</a>
      <a class="btn btn-ghost" href="${esc(c.hero.secondary.href)}">${esc(c.hero.secondary.label)}</a>
    </div>
    <p class="note">${esc(c.hero.note)}</p>
    <div class="hero-screenshot">${picture(root, c.hero.image, c.hero.imageAlt, {
      eager: true,
      sizes: '(max-width: 1100px) 100vw, 1100px',
    })}</div>
  </div>
</section>

<section id="features" aria-labelledby="features-heading">
  <div class="wrap">
    <div class="head"><span class="label">${esc(c.features.label)}</span><h2 id="features-heading">${esc(c.features.title)}</h2><p class="intro">${html(c.features.intro)}</p></div>
    <ul class="cards">
${features}
    </ul>
  </div>
</section>

<section id="how-it-works" class="alt" aria-labelledby="how-heading">
  <div class="wrap">
    <div class="head"><span class="label">${esc(c.how.label)}</span><h2 id="how-heading">${esc(c.how.title)}</h2></div>
    <ol class="steps">
${steps}
    </ol>
  </div>
</section>

<section id="your-routes" aria-labelledby="routes-heading">
  <div class="wrap">
    <div class="head"><span class="label">${esc(c.routes.label)}</span><h2 id="routes-heading">${esc(c.routes.title)}</h2><p class="intro">${html(c.routes.intro)}</p></div>
    <div class="paths">
${paths}
    </div>
    <p class="credit">${html(c.routes.credit)}</p>
  </div>
</section>

<section id="gallery" class="alt" aria-labelledby="gallery-heading">
  <div class="wrap">
    <div class="head"><span class="label">${esc(c.gallery.label)}</span><h2 id="gallery-heading">${esc(c.gallery.title)}</h2><p class="intro">${html(c.gallery.intro)}</p></div>
    <ul class="gallery">
${shots}
    </ul>
  </div>
</section>

<section id="faq" aria-labelledby="faq-heading">
  <div class="wrap">
    <div class="head"><span class="label">${esc(c.faq.label)}</span><h2 id="faq-heading">${esc(c.faq.title)}</h2></div>
    <div class="faq">
${faq}
    </div>
  </div>
</section>

<section id="cta" class="cta alt" aria-labelledby="cta-heading">
  <div class="wrap">
    <h2 id="cta-heading">${esc(c.cta.title)}</h2>
    <p class="intro" style="margin-left:auto;margin-right:auto">${html(c.cta.body)}</p>
    <div class="ctas">
      <a class="btn btn-primary" href="${esc(c.cta.primary.href)}">${esc(c.cta.primary.label)}</a>
      <a class="btn btn-ghost" href="${esc(c.cta.secondary.href)}">${esc(c.cta.secondary.label)}</a>
    </div>
  </div>
</section>`;

  return page({
    title: c.site.title,
    description: c.site.description,
    canonical: c.site.canonical,
    socialImage: c.site.socialImage,
    socialImageAlt: c.site.socialImageAlt,
    nav: c.nav,
    body,
    modal: true,
    extraScript: LEGACY_ANCHORS_JS,
  });
}

// The pre-#1258 page had #tech and #screenshots sections; old links to them
// land on their new homes rather than on the top of the page (AC2).
const LEGACY_ANCHORS_JS = `(function(){var h=location.hash;if(h==='#tech')location.replace('developers.html#tech');else if(h==='#screenshots')location.replace('#gallery');})();`;

function developers(c) {
  const d = c.developers;
  const body = `<section class="hero" aria-labelledby="dev-heading">
  <div class="wrap">
    <span class="badge">Open source · MIT</span>
    <h1 id="dev-heading">${esc(d.title)}</h1>
    <p class="sub">${html(d.intro)}</p>
  </div>
</section>
<section id="tech" aria-labelledby="tech-heading">
  <div class="wrap">
    <div class="head"><span class="label">Stack</span><h2 id="tech-heading">${esc(d.stackTitle)}</h2><p class="intro">${html(d.stackBody)}</p></div>
    <ul class="pills">
${d.stack.map((s) => `      <li>${esc(s)}</li>`).join('\n')}
    </ul>
  </div>
</section>
<section id="docs" class="alt" aria-labelledby="docs-heading">
  <div class="wrap">
    <div class="head"><span class="label">Dive deeper</span><h2 id="docs-heading">${esc(d.docsTitle)}</h2><p class="intro">${html(d.docsBody)}</p></div>
    <ul class="docs">
${d.docs.map((x) => `      <li><a href="${esc(x.href)}"${linkAttrs(x.href)}><h3>${x.title}</h3><p>${html(x.body)}</p></a></li>`).join('\n')}
    </ul>
  </div>
</section>`;
  return page({
    title: `${d.title} · VirtualRow`,
    description: d.description,
    canonical: new URL('developers.html', c.site.canonical).href,
    socialImage: c.site.socialImage,
    socialImageAlt: c.site.socialImageAlt,
    nav: [
      { href: './', label: 'Home' },
      { href: 'evolution.html', label: 'How it grew' },
      { href: 'changelog.html', label: 'Change log' },
      { href: c.site.repoUrl, label: 'GitHub' },
    ],
    body,
    modal: false,
  });
}

/** `docs/evolution/<file>` image, lazily loaded, linked to its full size. */
function evoShot(root, s) {
  const src = `evolution/${s.file}`;
  const { width, height } = pngSize(join(root, 'docs', src));
  return `<a class="shot" href="${esc(src)}" data-full-image><img src="${esc(src)}" alt="${esc(s.alt)}" width="${width}" height="${height}" loading="lazy" decoding="async" />${s.label ? `<span>${esc(s.label)}</span>` : ''}</a>`;
}

function evolution(root, c, m) {
  const compare = m.compare.shots.map((s) => `      <li>${evoShot(root, s)}</li>`).join('\n');
  const eras = m.eras
    .map(
      (e) => `  <article class="era" id="${esc(e.id)}" aria-labelledby="era-${esc(e.id)}">
    <div><p class="when">${esc(e.dates)}</p></div>
    <div>
      <h2 id="era-${esc(e.id)}">${esc(e.name)}</h2>
      <p class="headline">${html(e.headline)}</p>
      <ul class="feat">
${e.features.map((f) => `        <li>${html(f)}</li>`).join('\n')}
      </ul>
      <p class="refs">Issues and pull requests: ${e.links
        .map((n) => `<a href="${REPO_URL}/issues/${n}" rel="noopener noreferrer">#${n}</a>`)
        .join(', ')}</p>
      <ul class="shots">
${e.shots.map((s) => `        <li>${evoShot(root, s)}</li>`).join('\n')}
      </ul>
    </div>
  </article>`,
    )
    .join('\n');
  const body = `<section class="hero" aria-labelledby="evo-heading">
  <div class="wrap">
    <span class="badge">${esc(m.eras[0].dates.split(/[–-]/)[0].trim())} → today</span>
    <h1 id="evo-heading">${esc(m.title)}</h1>
    <p class="sub">${html(m.intro)}</p>
  </div>
</section>
<section id="compare" aria-labelledby="compare-heading">
  <div class="wrap">
    <div class="head"><h2 id="compare-heading">${esc(m.compare.title)}</h2></div>
    <ul class="compare">
${compare}
    </ul>
  </div>
</section>
<section id="timeline" class="alt" aria-label="Timeline">
  <div class="wrap">
${eras}
  </div>
</section>
<section class="cta" aria-labelledby="evo-cta">
  <div class="wrap">
    <h2 id="evo-cta">${esc(c.cta.title)}</h2>
    <div class="ctas"><a class="btn btn-primary" href="./app/">${esc(c.cta.primary.label)}</a><a class="btn btn-ghost" href="changelog.html">Read the change log</a></div>
  </div>
</section>`;
  return page({
    title: `${m.title} · VirtualRow`,
    description: m.description,
    canonical: new URL('evolution.html', c.site.canonical).href,
    socialImage: `evolution/${m.compare.shots[m.compare.shots.length - 1].file}`,
    socialImageAlt: m.compare.shots[m.compare.shots.length - 1].alt,
    nav: [
      { href: './', label: 'Home' },
      { href: '#compare', label: 'Then and now' },
      { href: '#timeline', label: 'Timeline' },
      { href: 'changelog.html', label: 'Change log' },
    ],
    body,
    modal: true,
  });
}

/** Render every page. Returns `{ 'docs/index.html': html, … }`; writes nothing. */
export function buildSite(root = REPO_ROOT) {
  const facts = readFacts(root);
  const values = placeholders(facts);
  const content = fillAll(JSON.parse(readFileSync(join(root, 'docs/site/content.json'), 'utf8')), values);
  const milestones = fillAll(JSON.parse(readFileSync(join(root, 'docs/evolution/milestones.json'), 'utf8')), values);
  FOOTER_LINKS = content.footer.links;
  return {
    'docs/index.html': landing(root, content),
    'docs/developers.html': developers(content),
    'docs/evolution.html': evolution(root, content, milestones),
  };
}

/** Every PNG the landing page shows, for the WebP derivative step. */
export function galleryFiles(root = REPO_ROOT) {
  const c = JSON.parse(readFileSync(join(root, 'docs/site/content.json'), 'utf8'));
  return [...new Set([c.hero.image, ...c.gallery.shots.map((s) => s.file)])];
}

async function makeDerivatives(root) {
  const { default: sharp } = await import('sharp');
  const outDir = join(root, 'docs/site/img');
  mkdirSync(outDir, { recursive: true });
  for (const file of galleryFiles(root)) {
    const src = join(root, 'docs', file);
    for (const w of DERIVATIVE_WIDTHS) {
      const out = join(outDir, `${basename(file, '.png')}-${w}.webp`);
      await sharp(src).resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toFile(out);
      console.log(`build-site: ${out}`);
    }
  }
}

async function main(argv) {
  const pages = buildSite();
  if (argv.includes('--check')) {
    const stale = Object.entries(pages).filter(
      ([rel, out]) => !existsSync(join(REPO_ROOT, rel)) || readFileSync(join(REPO_ROOT, rel), 'utf8') !== out,
    );
    if (stale.length) {
      console.error(`build-site: stale, run \`npm run build:site\`: ${stale.map(([r]) => r).join(', ')}`);
      process.exit(1);
    }
    console.log('build-site: committed pages are up to date');
    return;
  }
  for (const [rel, out] of Object.entries(pages)) {
    writeFileSync(join(REPO_ROOT, rel), out);
    console.log(`build-site: wrote ${rel}`);
  }
  if (argv.includes('--images')) await makeDerivatives(REPO_ROOT);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
