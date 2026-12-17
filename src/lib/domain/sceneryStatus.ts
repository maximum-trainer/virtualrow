/**
 * How true to life a course's scenery is, in words a rower understands.
 *
 * Read from the published landscape bundle index (#1181): each catalogue
 * course says whether its bake got a traced river line, the OpenStreetMap
 * layers (buildings, water, land cover) and the elevation profile.
 *
 * - real-world: the map layers and the hills are both baked;
 * - partial: some of it is baked, the rest loads live when the row starts;
 * - generic: nothing is baked, so the scene depends on the live map servers.
 */

export interface BundleIndexEntry {
  /** A traced river centreline, so the course follows the water. */
  readonly waterway: boolean;
  /** OpenStreetMap water, buildings, bridges and land cover. */
  readonly landscape: boolean;
  /** The elevation profile that shapes the hills. */
  readonly elevation: boolean;
}

export type SceneryStatusKind = 'real-world' | 'partial' | 'generic';

export interface SceneryStatus {
  readonly kind: SceneryStatusKind;
  /** Short badge text. */
  readonly label: string;
  /** One sentence for a tooltip or a panel. */
  readonly summary: string;
  /** What is real and what is not, one line each. */
  readonly details: readonly string[];
}

const LABELS: Readonly<Record<SceneryStatusKind, string>> = {
  'real-world': 'Real-world scenery',
  partial: 'Partly real-world',
  generic: 'Generic scenery',
};

const SUMMARIES: Readonly<Record<SceneryStatusKind, string>> = {
  'real-world': 'Built from real map and elevation data for this course.',
  partial: 'Some real map data is built in; the rest loads when you start.',
  generic:
    'No map data is built in for this course. Real scenery loads when you start if the map servers answer; otherwise you row through generic scenery.',
};

export function sceneryStatusOf(entry: BundleIndexEntry | undefined): SceneryStatus {
  if (!entry || (!entry.waterway && !entry.landscape && !entry.elevation)) {
    return {
      kind: 'generic',
      label: LABELS.generic,
      summary: SUMMARIES.generic,
      details: ['Buildings, water and hills load live when you start'],
    };
  }
  const kind: SceneryStatusKind = entry.landscape && entry.elevation ? 'real-world' : 'partial';
  return {
    kind,
    label: LABELS[kind],
    summary: SUMMARIES[kind],
    details: [
      entry.landscape
        ? 'Real buildings, bridges, water and land cover'
        : 'Buildings and water load live when you start',
      entry.elevation ? 'Real hills from elevation data' : 'Hills load live when you start',
      entry.waterway ? 'Course line follows the traced river' : 'Course line runs straight between the gates',
    ],
  };
}
