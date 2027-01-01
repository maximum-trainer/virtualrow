// #1761 D3 — the newest body weight in an intervals.icu wellness list
// (`[{ id: 'YYYY-MM-DD', weight: 80.2, ... }]`). Days without a usable weight
// are skipped. Pure.
import { isValidWeightKg } from './heartRateZones';

const weightOf = (entry: unknown): { id: string; kg: number } | null => {
  if (typeof entry !== 'object' || entry === null) return null;
  const id: unknown = 'id' in entry ? entry.id : null;
  const kg: unknown = 'weight' in entry ? entry.weight : null;
  return typeof id === 'string' && isValidWeightKg(kg) ? { id, kg } : null;
};

export const latestWellnessWeight = (body: unknown): number | null => {
  if (!Array.isArray(body)) return null;
  let best: { id: string; kg: number } | null = null;
  for (const entry of body) {
    const w = weightOf(entry);
    if (w && (best === null || w.id > best.id)) best = w;
  }
  return best?.kg ?? null;
};
