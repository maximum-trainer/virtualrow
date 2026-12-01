import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseTrackFile } from '../lib/utils/trackParsers';

// #822 D13: the file-import visual baselines compare three formats of one
// course, so the fixtures must parse to identical coordinates.
const DIR = path.resolve(__dirname, '../../playwright/fixtures/routes');

describe('visual-sample route fixtures (#822 D13)', () => {
  it('GPX, KML and GeoJSON parse to the same course', () => {
    const course = (ext: string) => {
      const name = `visual-sample.${ext}`;
      return parseTrackFile(name, fs.readFileSync(path.join(DIR, name), 'utf8')).coordinates;
    };
    const gpx = course('gpx');
    const kml = course('kml');
    const geojson = course('geojson');
    expect(gpx).toHaveLength(41);
    expect(kml).toEqual(gpx);
    expect(geojson).toEqual(gpx);
  });
});
