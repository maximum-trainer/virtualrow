/**
 * The website's live WebGPU check (webgpu.html). A plain inline script, since
 * the site ships no SvelteKit client: it asks for an adapter the way the
 * engine does before a row (`device.ts`), declines software adapters with the
 * engine's own list, and shows the page's message for the result. The page
 * holds the copy; the script only picks which `[data-when]` block shows and
 * fills the chip name in as text.
 */
import { SOFTWARE_HINTS } from '../renderer/engine/device';

/** Every result the check can end in. */
export const WEBGPU_CHECK_STATES = ['ok', 'missing', 'no-adapter', 'software'] as const;
export type WebGpuCheckState = (typeof WEBGPU_CHECK_STATES)[number];

export const WEBGPU_CHECK_JS = `(function(){
var HINTS=${JSON.stringify(SOFTWARE_HINTS)};
var box=document.getElementById('webgpu-check');if(!box)return;
function each(sel,fn){var els=box.querySelectorAll(sel);for(var i=0;i<els.length;i++)fn(els[i]);}
function done(state,name){
box.setAttribute('data-state',state);
each('[data-when]',function(el){el.hidden=el.getAttribute('data-when')!==state;});
each('[data-fill="adapter"]',function(el){el.textContent=name||'your graphics chip';});
var bt=navigator.bluetooth?'yes':'no';
each('[data-bt]',function(el){el.hidden=el.getAttribute('data-bt')!==bt;});
}
var gpu=navigator.gpu;
if(!gpu||typeof gpu.requestAdapter!=='function'){done('missing');return;}
var req;try{req=gpu.requestAdapter({powerPreference:'high-performance'});}catch(e){done('no-adapter');return;}
Promise.resolve(req).then(function(a){
if(!a){done('no-adapter');return;}
var i=a.info||{};
var hay=((i.vendor||'')+' '+(i.architecture||'')+' '+(i.description||'')).toLowerCase();
var sw=!!a.isFallbackAdapter||HINTS.some(function(h){return hay.indexOf(h)>=0;});
var name=[i.vendor,i.architecture,i.description].filter(function(p){return typeof p==='string'&&p.length>0;}).join(' / ');
done(sw?'software':'ok',name);
},function(){done('no-adapter');});
})();`;
