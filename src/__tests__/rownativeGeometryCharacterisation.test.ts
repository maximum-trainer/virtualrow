/**
 * Pins `resolveCourseGeometry` on every recorded rownative course, each
 * resolved five ways: with no options; with an attached track (its own gate
 * chain, which fits, and a stray two-point line, which does not); with a
 * waterway provider that returns a seeded wobble through the gates, one
 * that answers null and one that throws; and the Overpass-backed courses
 * against their recorded answers. Each result is pinned by source,
 * confidence, warnings and a digest of its line, rounded to six figures.
 * Recorded before `resolveLine` was split into one function per source.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../lib/types/index';
import {
  resolveCourseGeometry,
  type ResolveCourseGeometryOptions,
  type RownativeCourseGeometryInput,
  type WaterwayPathProvider,
} from '../lib/adapters/rownativeGeometry';
import { OsmWaterwayPathProvider } from '../lib/adapters/osmWaterwayPathProvider';

const ROOT = join(process.cwd(), 'src/__tests__/fixtures');
const read = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const courses = readdirSync(join(ROOT, 'rownative'))
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => [file, read(`rownative/${file}`) as RownativeCourseGeometryInput] as const);

function round(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v)));
}
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(round(value))).digest('hex').slice(0, 16);

async function describeResolve(course: RownativeCourseGeometryInput, options: ResolveCourseGeometryOptions): Promise<string> {
  try {
    const r = await resolveCourseGeometry(course, options);
    return `${r.source} ${String(round(r.confidence))} ${JSON.stringify(r.warnings)} ${r.coordinates.length} ${digest(r.coordinates)} ${digest(r.gates)} ${digest(r.stakeTurns)}`;
  } catch (error) {
    return `threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;
  }
}

/** A provider whose path wobbles a few metres either side of the straight gate chain. */
const wobblyProvider: WaterwayPathProvider = {
  findPath: async (gates: Coordinate[]) =>
    gates.flatMap((gate, i) => {
      const next = gates[i + 1];
      if (!next) return [gate];
      return [0, 0.25, 0.5, 0.75].map((f, k) => ({
        lat: gate.lat + (next.lat - gate.lat) * f + (k % 2 === 0 ? 0 : 0.00003),
        lng: gate.lng + (next.lng - gate.lng) * f,
      }));
    }),
};
const nullProvider: WaterwayPathProvider = { findPath: async () => null };
const throwingProvider: WaterwayPathProvider = {
  findPath: async () => {
    throw new Error('overpass down');
  },
};

describe('resolveCourseGeometry — characterisation', () => {
  it('gives the recorded geometry for every recorded course under every source', async () => {
    const lines: string[] = [];
    for (const [file, course] of courses) {
      const plain = await resolveCourseGeometry(course).catch(() => null);
      const ownLine = plain?.gates ?? [];
      lines.push(`${file} none ${await describeResolve(course, {})}`);
      lines.push(`${file} track ${await describeResolve(course, { attachedTrack: ownLine })}`);
      lines.push(`${file} stray ${await describeResolve(course, { attachedTrack: [{ lat: 0, lng: 0 }, { lat: 0.001, lng: 0.001 }] })}`);
      lines.push(`${file} wobbly ${await describeResolve(course, { osmProvider: wobblyProvider })}`);
      lines.push(`${file} null ${await describeResolve(course, { osmProvider: nullProvider })}`);
      lines.push(`${file} throws ${await describeResolve(course, { osmProvider: throwingProvider })}`);
    }
    for (const id of [171, 233, 261]) {
      const answer = read(`overpass/overpass-${id}.json`);
      const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => answer }));
      // The provider takes a fetch; the mock answers the one call it makes.
      const osmProvider = new OsmWaterwayPathProvider(fetchMock as unknown as typeof fetch);
      lines.push(`overpass-${id} ${await describeResolve(read(`overpass/course-${id}.json`) as RownativeCourseGeometryInput, { osmProvider })}`);
    }
    expect(lines.join('\n')).toMatchSnapshot();
    // Heavy corpus: give CI's coverage run room.
  }, 30_000);
});
