/**
 * Static fragments of the marketing site (#1258): the logo, feature icons and
 * the two tiny inline scripts. The site routes set `csr = false`, so these
 * scripts are the only JavaScript the pages ship.
 */

export const LOGO_SVG = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true"><rect width="28" height="28" rx="8" fill="#2474d9"/><path d="M8 20L20 8" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><ellipse cx="20.5" cy="7.5" rx="3.5" ry="2" transform="rotate(-45 20.5 7.5)" fill="#4a9bff"/><circle cx="8" cy="20" r="1.8" fill="#fff"/></svg>`;

/** The logo as an inline favicon, so the pages make no request for one. */
export const FAVICON_HREF = `data:image/svg+xml,${encodeURIComponent(LOGO_SVG.replace('aria-hidden="true"', 'xmlns="http://www.w3.org/2000/svg"'))}`;

export const ICONS: Readonly<Record<string, string>> = {
  water: '<path d="M2 16c2 0 2-1.5 4-1.5S8 16 10 16s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><path d="M2 20c2 0 2-1.5 4-1.5S8 20 10 20s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5"/><path d="M5 12l7-8 7 8"/>',
  bluetooth: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
  map: '<path d="M9 3 3 5v16l6-2 6 2 6-2V3l-6 2-6-2Z"/><path d="M9 3v16M15 5v16"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  flag: '<path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/><path d="M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/>',
};

/** Click-to-enlarge for every `[data-full-image]` link (#63). */
export const MODAL_JS = `(function(){var m=document.getElementById('modal');if(!m)return;var img=m.querySelector('img'),btn=m.querySelector('button'),last=null;
function close(){m.classList.remove('open');img.removeAttribute('src');document.body.style.overflow='';if(last)last.focus();}
document.querySelectorAll('[data-full-image]').forEach(function(a){a.addEventListener('click',function(e){if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();last=a;var t=a.querySelector('img');img.src=a.getAttribute('href');img.alt=t?t.alt:'';m.classList.add('open');document.body.style.overflow='hidden';btn.focus();});});
btn.addEventListener('click',close);m.addEventListener('click',function(e){if(e.target===m)close();});
document.addEventListener('keydown',function(e){if(!m.classList.contains('open'))return;if(e.key==='Escape')close();else if(e.key==='Tab'){e.preventDefault();btn.focus();}});})();`;

/**
 * The pre-#1258 landing page had #tech and #screenshots sections; old links
 * to them land on their new homes (#1258 AC2).
 */
export const LEGACY_ANCHORS_JS = "(function(){var h=location.hash;if(h==='#tech')location.replace('/virtualrow/developers.html#tech');else if(h==='#screenshots')location.replace('#gallery');})();";
