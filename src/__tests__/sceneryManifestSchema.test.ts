import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import rawManifest from '../../public/assets/scenery/manifest.json';

// #891 FR6 / AC6: the manifest's shape is committed as a JSON Schema at
// `public/assets/scenery/manifest.schema.json`, and this spec validates the
// shipped manifest against it. Mirrors how `route-placements.schema.json`
// documents `route-placements.json`. The engine's runtime read still uses
// the plain structural guard in `src/lib/utils/sceneryManifest.ts`; the
// schema exists so a human reading the file (or a tool indexing it) has a
// single canonical description.

const ROOT = path.resolve(__dirname, '../..');
const SCHEMA_PATH = path.join(ROOT, 'public/assets/scenery/manifest.schema.json');

type Schema = {
  $schema?: string;
  $ref?: string;
  type?: string;
  required?: string[];
  additionalProperties?: boolean | Schema;
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, Schema>;
  items?: Schema;
  pattern?: string;
  minimum?: number;
  definitions?: Record<string, Schema>;
};

const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8')) as Schema;

/** Resolve a `#/definitions/<name>` ref against the root schema. */
const deref = (sub: Schema): Schema => {
  if (!sub.$ref) return sub;
  const match = /^#\/definitions\/(.+)$/.exec(sub.$ref);
  if (!match) throw new Error(`unsupported ref ${sub.$ref}`);
  const target = schema.definitions?.[match[1]!];
  if (!target) throw new Error(`unknown ref ${sub.$ref}`);
  return target;
};

const typeOf = (value: unknown): string => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  const t = typeof value;
  if (t === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return t;
};

/** Walk `value` against `schema`, returning the list of problems. */
const walk = (value: unknown, sub: Schema, where: string): string[] => {
  const node = deref(sub);
  const errors: string[] = [];
  if (node.type) {
    const actual = typeOf(value);
    const ok = node.type === 'number' ? actual === 'number' || actual === 'integer' : actual === node.type;
    if (!ok) errors.push(`${where}: expected ${node.type}, got ${actual}`);
  }
  if (typeof value === 'number' && typeof node.minimum === 'number' && value < node.minimum) {
    errors.push(`${where}: ${value} < minimum ${node.minimum}`);
  }
  if (typeof value === 'string' && node.pattern) {
    if (!new RegExp(node.pattern).test(value)) errors.push(`${where}: ${JSON.stringify(value)} does not match /${node.pattern}/`);
  }
  if (Array.isArray(value) && node.items) {
    value.forEach((item, i) => errors.push(...walk(item, node.items as Schema, `${where}[${i}]`)));
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const key of node.required ?? []) {
      if (!(key in obj)) errors.push(`${where}: missing required property ${key}`);
    }
    for (const [key, child] of Object.entries(obj)) {
      const propSchema = node.properties?.[key];
      if (propSchema) {
        errors.push(...walk(child, propSchema, `${where}.${key}`));
        continue;
      }
      const patternHit = Object.entries(node.patternProperties ?? {}).find(([re]) => new RegExp(re).test(key));
      if (patternHit) {
        errors.push(...walk(child, patternHit[1], `${where}.${key}`));
        continue;
      }
      if (node.additionalProperties === false) {
        errors.push(`${where}: unexpected property ${key}`);
      } else if (node.additionalProperties && typeof node.additionalProperties === 'object') {
        errors.push(...walk(child, node.additionalProperties, `${where}.${key}`));
      }
    }
  }
  return errors;
};

describe('scenery manifest schema (#891 FR6 / AC6)', () => {
  it('is valid JSON Schema draft-07 with the required top-level keys', () => {
    expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    expect(schema.type).toBe('object');
    expect(schema.required).toEqual(['totalBytes', 'models']);
    expect(schema.definitions?.['entry']).toBeDefined();
    expect(schema.definitions?.['footprint']).toBeDefined();
    expect(schema.definitions?.['lod1']).toBeDefined();
  });

  it('the shipped manifest validates against the schema', () => {
    expect(walk(rawManifest, schema, 'manifest')).toEqual([]);
  });

  it('breaks when an entry is missing `bytes` (red test for AC6)', () => {
    const broken = JSON.parse(JSON.stringify(rawManifest)) as { models: Record<string, Record<string, unknown>> };
    const firstId = Object.keys(broken.models)[0];
    delete broken.models[firstId!]!['bytes'];
    expect(walk(broken, schema, 'manifest')).toContain(`manifest.models.${firstId}: missing required property bytes`);
  });

  it('breaks when an entry carries a stray property', () => {
    const broken = JSON.parse(JSON.stringify(rawManifest)) as { models: Record<string, Record<string, unknown>> };
    const firstId = Object.keys(broken.models)[0];
    broken.models[firstId!]!['unexpectedField'] = 42;
    expect(walk(broken, schema, 'manifest')).toContain(`manifest.models.${firstId}: unexpected property unexpectedField`);
  });

  it('breaks when a path does not match the GLB pattern', () => {
    const broken = JSON.parse(JSON.stringify(rawManifest)) as { models: Record<string, Record<string, unknown>> };
    const firstId = Object.keys(broken.models)[0];
    broken.models[firstId!]!['path'] = 'assets/scenery/BAD.gltf';
    expect(walk(broken, schema, 'manifest').some((e) => e.includes('does not match'))).toBe(true);
  });
});
