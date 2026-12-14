// #1327 FR2 — the courses a catalogue change asks the landscape bake for.
//
//   node scripts/landscape-catalogue-diff.mjs <before.json> <after.json>
//
// Prints the added/edited course ids, comma-separated (empty when none), for
// `bake-landscape-bundles.ts --courses`. A missing <before> (first commit of
// the file) counts every course as added.
import { existsSync, readFileSync } from 'node:fs';
import { catalogueChanges } from './landscapeCatalogue.mjs';

const [beforePath, afterPath] = process.argv.slice(2);
if (!afterPath) {
  console.error('usage: node scripts/landscape-catalogue-diff.mjs <before.json> <after.json>');
  process.exit(2);
}
const read = (path) => (path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []);
const { rebake, removed } = catalogueChanges(read(beforePath), read(afterPath));
console.error(`catalogue change: ${rebake.length} to bake, ${removed.length} removed${removed.length ? ` (${removed.join(',')})` : ''}`);
process.stdout.write(rebake.join(','));
