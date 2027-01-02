// #1764 Phase 7 — writes src/lib/domain/siteFacts.generated.ts: the engine and
// app facts the website quotes, as plain data, so the website repository can
// read them from `@virtualrow/domain` without importing the engine.
//
// Run after changing a tier table, SOFTWARE_HINTS or the demo route:
//   npm run site-facts
// src/__tests__/siteFactsGenerated.test.ts fails while the file is stale.
import { writeFileSync } from 'node:fs';
import { siteFactsSource } from './siteFactsSource';

writeFileSync(new URL('../src/lib/domain/siteFacts.generated.ts', import.meta.url), siteFactsSource());
console.log('site facts: wrote src/lib/domain/siteFacts.generated.ts');
