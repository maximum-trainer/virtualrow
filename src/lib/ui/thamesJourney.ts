// #1144 FR5 — the Thames journey, loaded on demand: its baked line and
// landmarks (~20 KB gzipped) ship as their own chunk, fetched the first time
// the Progress page or an end-of-row unlock check needs them.
import { journeyFromData, type Journey, type JourneyData } from '../domain/journeys';

let cached: Promise<Journey> | null = null;

export function loadThamesJourney(): Promise<Journey> {
  cached ??= import('../../data/journeys/thames.json').then((m) => journeyFromData(m.default as unknown as JourneyData));
  return cached;
}
