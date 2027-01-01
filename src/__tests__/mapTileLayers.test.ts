import { describe, it, expect, beforeEach } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_ROUTE_MAP_LAYER,
  EOX_TILE_HOST,
  ROUTE_MAP_LAYERS,
  ROUTE_MAP_LAYER_STORAGE_KEY,
  SATELLITE_MOSAIC,
  SATELLITE_MOSAICS,
  creditText,
  eoxTileTemplate,
  isRouteMapLayer,
  isTileLayerFailure,
  readStoredRouteMapLayer,
  routeMapCredits,
  routeMapStyle,
  tileUrl,
  writeStoredRouteMapLayer,
} from '../lib/utils/mapTileLayers';

/**
 * #1598 — the Routes map's tile layers: Map (OSM), Terrain (EOX terrain-light)
 * and Satellite (EOxCloudless + EOX's bright label overlay).
 */
describe('mapTileLayers (#1598)', () => {
  describe('URL builder (AC3)', () => {
    it('pins EOX WMTS order {z}/{y}/{x}: TileRow (y) before TileCol (x)', () => {
      const template = eoxTileTemplate('terrain-light_3857', 'jpg');
      expect(template).toBe(
        'https://tiles.maps.eox.at/wmts/1.0.0/terrain-light_3857/default/g/{z}/{y}/{x}.jpg',
      );
      expect(tileUrl(template, 14, 4955, 6057)).toBe(
        'https://tiles.maps.eox.at/wmts/1.0.0/terrain-light_3857/default/g/14/6057/4955.jpg',
      );
    });

    it('keeps OSM order {z}/{x}/{y}', () => {
      expect(tileUrl('https://tile.openstreetmap.org/{z}/{x}/{y}.png', 3, 2, 5)).toBe(
        'https://tile.openstreetmap.org/3/2/5.png',
      );
    });

    it('places x and y where the template says, for any tile', () => {
      fc.assert(
        fc.property(fc.integer({ min: 0, max: 18 }), fc.nat(), fc.nat(), (z, x, y) => {
          expect(tileUrl('{z}|{x}|{y}', z, x, y)).toBe(`${z}|${x}|${y}`);
          expect(tileUrl(eoxTileTemplate('a', 'jpg'), z, x, y).endsWith(`/g/${z}/${y}/${x}.jpg`)).toBe(true);
        }),
      );
    });

    it('uses the EPSG:3857 layer ids on the EOX host', () => {
      const ids = (['terrain', 'satellite'] as const).flatMap((layer) =>
        Object.values(routeMapStyle(layer).sources).flatMap((s) => s.tiles),
      );
      expect(ids.length).toBeGreaterThan(0);
      for (const url of ids) {
        expect(url.startsWith(`https://${EOX_TILE_HOST}/wmts/1.0.0/`)).toBe(true);
        expect(url).toMatch(/_3857\/default\/g\/\{z\}\/\{y\}\/\{x\}\.(jpg|png)$/);
      }
    });
  });

  describe('style builder', () => {
    it('Map is the current OSM raster style', () => {
      const style = routeMapStyle('map');
      expect(Object.keys(style.sources)).toEqual(['osm']);
      expect(style.sources['osm']?.tiles).toEqual(['https://tile.openstreetmap.org/{z}/{x}/{y}.png']);
      expect(style.layers.map((l) => l.id)).toEqual(['osm']);
    });

    it('Terrain draws EOX terrain-light', () => {
      const style = routeMapStyle('terrain');
      expect(style.sources['terrain']?.tiles[0]).toContain('/terrain-light_3857/');
      expect(style.layers.map((l) => l.id)).toEqual(['terrain']);
    });

    it('Satellite draws the chosen mosaic with the bright label overlay on top', () => {
      const style = routeMapStyle('satellite');
      expect(style.sources['satellite']?.tiles[0]).toContain(`/${SATELLITE_MOSAIC.layerId}/`);
      expect(style.sources['labels']?.tiles[0]).toContain('/overlay_bright_3857/');
      expect(style.layers.map((l) => l.id)).toEqual(['satellite', 'labels']);
    });

    it('FR3: satellite stops at the mosaic native zoom so MapLibre overzooms instead of asking for upsampled tiles', () => {
      // EOX serves 3857 tiles to z18 (z19 is 404, checked 2026-12-20), but
      // Sentinel-2 is ~10 m/px: z14 is the last level with real detail.
      expect(routeMapStyle('satellite').sources['satellite']?.maxzoom).toBe(14);
      expect(routeMapStyle('satellite').sources['labels']?.maxzoom).toBe(18);
      expect(routeMapStyle('terrain').sources['terrain']?.maxzoom).toBe(18);
      expect(routeMapStyle('map').sources['osm']?.maxzoom).toBe(19);
    });

    it('every source is a 256 px raster', () => {
      for (const layer of ROUTE_MAP_LAYERS) {
        for (const s of Object.values(routeMapStyle(layer).sources)) {
          expect(s.type).toBe('raster');
          expect(s.tileSize).toBe(256);
        }
      }
    });
  });

  describe('credits (FR2 / AC2)', () => {
    it('Map credits OpenStreetMap', () => {
      expect(creditText('map')).toBe('© OpenStreetMap contributors');
      expect(routeMapCredits('map')[0]?.href).toBe('https://www.openstreetmap.org/copyright');
    });

    it('Terrain carries EOX terrain-light’s exact credit', () => {
      expect(creditText('terrain')).toBe('Data © OpenStreetMap contributors and others, Rendering © EOX');
      expect(routeMapCredits('terrain')[0]?.href).toBe('https://maps.eox.at');
    });

    it('Satellite credits the mosaic, its licence and the label overlay', () => {
      expect(creditText('satellite')).toBe(
        'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)' +
          ' · CC BY 4.0' +
          ' · Labels: Data © OpenStreetMap contributors, Rendering © EOX and MapServer',
      );
      const hrefs = routeMapCredits('satellite').map((c) => c.href);
      expect(hrefs).toEqual([
        'https://cloudless.eox.at',
        'https://creativecommons.org/licenses/by/4.0/',
        'https://maps.eox.at',
      ]);
    });

    it('every credit is an https link', () => {
      for (const layer of ROUTE_MAP_LAYERS) {
        for (const c of routeMapCredits(layer)) expect(c.href).toMatch(/^https:\/\//);
      }
    });
  });

  describe('satellite mosaic (D1)', () => {
    it('defaults to the 2016 CC BY 4.0 mosaic, which has no NonCommercial clause', () => {
      expect(SATELLITE_MOSAIC).toBe(SATELLITE_MOSAICS.ccBy2016);
      expect(SATELLITE_MOSAIC.layerId).toBe('s2cloudless_3857');
      expect(SATELLITE_MOSAIC.licence.name).toBe('CC BY 4.0');
    });

    it('keeps the 2024 CC BY-NC-SA mosaic one constant away', () => {
      expect(SATELLITE_MOSAICS.ccByNcSa2024.layerId).toBe('s2cloudless-2024_3857');
      expect(SATELLITE_MOSAICS.ccByNcSa2024.licence.name).toBe('CC BY-NC-SA 4.0');
    });
  });

  describe('layer preference (FR1)', () => {
    beforeEach(() => localStorage.clear());

    it('defaults to Terrain (D2, the maintainer 2026-12-20) when nothing is stored', () => {
      expect(DEFAULT_ROUTE_MAP_LAYER).toBe('terrain');
      expect(readStoredRouteMapLayer()).toBe('terrain');
    });

    it('round-trips each layer through localStorage', () => {
      for (const layer of ROUTE_MAP_LAYERS) {
        writeStoredRouteMapLayer(layer);
        expect(localStorage.getItem(ROUTE_MAP_LAYER_STORAGE_KEY)).toBe(layer);
        expect(readStoredRouteMapLayer()).toBe(layer);
      }
    });

    it('ignores a stored value it does not know', () => {
      localStorage.setItem(ROUTE_MAP_LAYER_STORAGE_KEY, 'hybrid');
      expect(readStoredRouteMapLayer()).toBe('terrain');
    });

    it('isRouteMapLayer accepts exactly the three layers', () => {
      expect(ROUTE_MAP_LAYERS).toEqual(['map', 'terrain', 'satellite']);
      fc.assert(
        fc.property(fc.string(), (s) => {
          expect(isRouteMapLayer(s)).toBe((ROUTE_MAP_LAYERS as readonly string[]).includes(s));
        }),
      );
    });
  });

  describe('tile failure (FR6)', () => {
    it('flags errors from an EOX source', () => {
      expect(isTileLayerFailure({ sourceId: 'terrain' })).toBe(true);
      expect(isTileLayerFailure({ sourceId: 'satellite' })).toBe(true);
      expect(isTileLayerFailure({ sourceId: 'labels' })).toBe(true);
    });

    it('does not flag OSM, other sources or non-events', () => {
      expect(isTileLayerFailure({ sourceId: 'osm' })).toBe(false);
      expect(isTileLayerFailure({ sourceId: 'world' })).toBe(false);
      expect(isTileLayerFailure({ error: new Error('x') })).toBe(false);
      expect(isTileLayerFailure(null)).toBe(false);
      expect(isTileLayerFailure('terrain')).toBe(false);
    });
  });
});
