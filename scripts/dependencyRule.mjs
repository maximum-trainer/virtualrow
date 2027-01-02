// #1764 FR1.4: the module dependency rule. It says which parts of the code
// may import which, so the seams a later repo split needs stay open:
//
//   domain, types            import only each other (pure, framework-free)
//   renderer, scenery,       never import adapters, ui, entry, routes or site
//   scene, utils             (renderer and scenery are one engine module)
//   site                     never imports the engine, adapters, ui or routes
//   workers/api              imports nothing outside itself
//   scripts                  import nothing from src/ (bakes get shared code
//                            from packages, not from the app)
//
// Imports that break it today are listed in ratchet/dependency-rule.json,
// which may only shrink (node scripts/dependency-rule.mjs --write drops
// entries the code no longer needs; it never adds one). Type-only imports
// count: a package split needs them gone too.
import path from 'node:path';
import ts from 'typescript';

const WRITE_HINT = '(node scripts/dependency-rule.mjs --write)';
const ENGINE_FORBIDS = ['adapters', 'ui', 'entry', 'routes', 'site'];

/** Per restricted module: `allow` (only these) or `forbid` (never these). */
const RULES = {
  domain: { allow: ['domain', 'types'] },
  types: { allow: ['types', 'domain'] },
  renderer: { forbid: ENGINE_FORBIDS },
  scenery: { forbid: ENGINE_FORBIDS },
  scene: { forbid: ENGINE_FORBIDS },
  utils: { forbid: ENGINE_FORBIDS },
  site: { forbid: ['renderer', 'scenery', 'adapters', 'ui', 'entry', 'routes'] },
  worker: { allow: ['worker'] },
  scripts: { allow: ['scripts'] },
};

/** The module a repo path belongs to. */
export function moduleOf(file) {
  const parts = file.split('/');
  if (parts[0] === 'src' && parts[1] === 'lib') return parts.length > 3 ? parts[2] : 'lib';
  if (parts[0] === 'src') return parts.length > 2 ? parts[1] : 'src';
  if (parts[0] === 'workers' && parts[1] === 'api') return 'worker';
  return parts[0];
}

const SOURCE = /\.(ts|js|mjs|cjs|svelte)$/;
const NOT_PRODUCTION = /__tests__\/|\.test\.|\.spec\.|\.d\.ts$|\/vendor\/|^workers\/api\/test\//;

/** True for production source the rule applies to. */
export function isScanned(file) {
  const inScope = file.startsWith('src/') || file.startsWith('workers/api/') || file.startsWith('scripts/');
  return inScope && SOURCE.test(file) && !NOT_PRODUCTION.test(file);
}

const scriptBlocks = (source) => [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');

/** Every module specifier a file imports (static, type-only, re-export, dynamic). */
export function importSpecifiers(source, file) {
  const code = file.endsWith('.svelte') ? scriptBlocks(source) : source;
  return ts.preProcessFile(code, true, true).importedFiles.map((f) => f.fileName);
}

/** The repo path an import points at, or null for a package or builtin. */
export function resolveSpecifier(fromFile, specifier) {
  if (specifier.startsWith('$lib/')) return `src/lib/${specifier.slice(5)}`;
  if (!specifier.startsWith('.')) return null;
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
}

/** The modules in `targets` that `from` may not import. */
export function forbiddenEdges(from, targets) {
  const rule = RULES[from];
  if (!rule) return [];
  return targets.filter((to) => (rule.allow ? !rule.allow.includes(to) : rule.forbid.includes(to)));
}

/** Forbidden modules each scanned file imports: `{ file: [module, …] }`. */
export function scanRepo(files, read) {
  const found = {};
  for (const file of files.filter(isScanned)) {
    const targets = importSpecifiers(read(file), file)
      .map((spec) => resolveSpecifier(file, spec))
      .filter((p) => p !== null)
      .map(moduleOf);
    const bad = [...new Set(forbiddenEdges(moduleOf(file), targets))].sort();
    if (bad.length > 0) found[file] = bad;
  }
  return found;
}

const unlisted = (found, allowlist) =>
  Object.entries(found).flatMap(([file, modules]) =>
    modules
      .filter((m) => !(allowlist[file] ?? []).includes(m))
      .map((m) => `${file} imports ${m}, which the dependency rule forbids for ${moduleOf(file)} (see scripts/dependencyRule.mjs)`),
  );

const stale = (found, allowlist) =>
  Object.entries(allowlist).flatMap(([file, modules]) =>
    modules
      .filter((m) => !(found[file] ?? []).includes(m))
      .map((m) => `${file} no longer imports ${m}: drop it from ratchet/dependency-rule.json ${WRITE_HINT}`),
  );

/** Problems with the code against the ratchet: new forbidden imports and stale entries. */
export function checkDependencies(found, ratchet) {
  return [...unlisted(found, ratchet.allowlist), ...stale(found, ratchet.allowlist)];
}

/** The ratchet with every entry the code no longer needs dropped; never adds one. */
export function tightened(found, ratchet) {
  const allowlist = {};
  for (const [file, modules] of Object.entries(ratchet.allowlist)) {
    const still = modules.filter((m) => (found[file] ?? []).includes(m));
    if (still.length > 0) allowlist[file] = still;
  }
  return { ...ratchet, allowlist };
}
