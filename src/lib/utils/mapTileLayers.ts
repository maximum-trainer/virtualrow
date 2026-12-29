/**
 * #1598 — raster tile layers for the Routes map and route-card thumbnails:
 * Map (OpenStreetMap), Terrain (EOX terrain-light) and Satellite (EOxCloudless
 * Sentinel-2 mosaic with EOX's bright label overlay).
 *
 * Facts checked against https://tiles.maps.eox.at/wmts/1.0.0/WMTSCapabilities.xml
 * on 2026-12-20: the EPSG:3857 layers live under tile-matrix-set `g`, the URL
 * order is {TileMatrix}/{TileRow}/{TileCol} = {z}/{y}/{x}, tiles are served to
 * z18 (z19 is 404), and the host answers cross-origin fetches. The credit
 * strings are the layers' own capabilities abstracts.
 */

export type RouteMapLayer = 'map' | 'terrain' | 'satellite';

export const ROUTE_MAP_LAYERS: readonly RouteMapLayer[] = ['map', 'terrain', 'satellite'];

/** D2 (maintainer, 2026-12-20): Terrain first, which also lightens our load on OSM's tile servers. */
export const DEFAULT_ROUTE_MAP_LAYER: RouteMapLayer = 'terrain';

/** FR4: the one switch for which layer the route-card thumbnails draw. */
export const THUMBNAIL_TILE_LAYER: RouteMapLayer = 'terrain';

export const ROUTE_MAP_LAYER_STORAGE_KEY = 'virtualrow:route-map-layer';

export const EOX_TILE_HOST = 'tiles.maps.eox.at';

export const OSM_TILE_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export interface MapCredit {
  text: string;
  href: string;
}

export interface SatelliteMosaic {
  layerId: string;
  credit: MapCredit;
  licence: MapCredit & { name: string };
}

/**
 * The EOxCloudless mosaics we can draw. 2018-2025 are CC BY-NC-SA 4.0; the
 * 2016 mosaic is CC BY 4.0.
 */
export const SATELLITE_MOSAICS = {
  ccBy2016: {
    layerId: 's2cloudless_3857',
    credit: {
      text: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)',
      href: 'https://cloudless.eox.at',
    },
    licence: {
      name: 'CC BY 4.0',
      text: 'CC BY 4.0',
      href: 'https://creativecommons.org/licenses/by/4.0/',
    },
  },
  ccByNcSa2024: {
    layerId: 's2cloudless-2024_3857',
    credit: {
      text: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)',
      href: 'https://cloudless.eox.at',
    },
    licence: {
      name: 'CC BY-NC-SA 4.0',
      text: 'CC BY-NC-SA 4.0',
      href: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    },
  },
} as const satisfies Record<string, SatelliteMosaic>;

/**
 * D1 (maintainer, 2026-12-20): the 2016 CC BY mosaic — older imagery, but no
 * NonCommercial clause to weigh against the "Buy me a coffee" link (#1395).
 */
export const SATELLITE_MOSAIC: SatelliteMosaic = SATELLITE_MOSAICS.ccBy2016;

/** Sentinel-2 is ~10 m/px: past z14 EOX only upsamples, so let MapLibre overzoom. */
const SATELLITE_MAX_ZOOM = 14;
/** EOX's last served level (z19 answers 404). */
const EOX_MAX_ZOOM = 18;
const OSM_MAX_ZOOM = 19;

/** An EOX WMTS 3857 tile template. Note the {y}/{x} order (TileRow before TileCol). */
export function eoxTileTemplate(layerId: string, ext: 'jpg' | 'png'): string {
  return `https://${EOX_TILE_HOST}/wmts/1.0.0/${layerId}/default/g/{z}/{y}/{x}.${ext}`;
}

/** Fill an XYZ template, wherever it puts {x} and {y}. */
export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replaceAll('{z}', String(z))
    .replaceAll('{x}', String(x))
    .replaceAll('{y}', String(y));
}

export interface RasterSource {
  type: 'raster';
  tiles: string[];
  tileSize: 256;
  maxzoom: number;
}

export interface RouteMapStyle {
  version: 8;
  sources: Record<string, RasterSource>;
  layers: Array<{ id: string; type: 'raster'; source: string }>;
}

const raster = (template: string, maxzoom: number): RasterSource => ({
  type: 'raster',
  tiles: [template],
  tileSize: 256,
  maxzoom,
});

const TERRAIN_TEMPLATE = eoxTileTemplate('terrain-light_3857', 'jpg');
const LABELS_TEMPLATE = eoxTileTemplate('overlay_bright_3857', 'png');

/** The XYZ template a single-tile backdrop (route-card thumbnail) uses for a layer. */
export function backdropTemplate(layer: RouteMapLayer): string {
  switch (layer) {
    case 'map':
      return OSM_TILE_TEMPLATE;
    case 'terrain':
      return TERRAIN_TEMPLATE;
    case 'satellite':
      return eoxTileTemplate(SATELLITE_MOSAIC.layerId, 'jpg');
  }
}

/** The MapLibre style for one layer. Credits are drawn by the component (FR2). */
export function routeMapStyle(layer: RouteMapLayer): RouteMapStyle {
  switch (layer) {
    case 'map':
      return {
        version: 8,
        sources: { osm: raster(OSM_TILE_TEMPLATE, OSM_MAX_ZOOM) },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      };
    case 'terrain':
      return {
        version: 8,
        sources: { terrain: raster(TERRAIN_TEMPLATE, EOX_MAX_ZOOM) },
        layers: [{ id: 'terrain', type: 'raster', source: 'terrain' }],
      };
    case 'satellite':
      return {
        version: 8,
        sources: {
          satellite: raster(eoxTileTemplate(SATELLITE_MOSAIC.layerId, 'jpg'), SATELLITE_MAX_ZOOM),
          labels: raster(LABELS_TEMPLATE, EOX_MAX_ZOOM),
        },
        layers: [
          { id: 'satellite', type: 'raster', source: 'satellite' },
          { id: 'labels', type: 'raster', source: 'labels' },
        ],
      };
  }
}

/** FR2: the active layer's credits, each linked. */
export function routeMapCredits(layer: RouteMapLayer): MapCredit[] {
  switch (layer) {
    case 'map':
      return [{ text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' }];
    case 'terrain':
      return [
        {
          text: 'Data © OpenStreetMap contributors and others, Rendering © EOX',
          href: 'https://maps.eox.at',
        },
      ];
    case 'satellite':
      return [
        SATELLITE_MOSAIC.credit,
        { text: SATELLITE_MOSAIC.licence.text, href: SATELLITE_MOSAIC.licence.href },
        {
          text: 'Labels: Data © OpenStreetMap contributors, Rendering © EOX and MapServer',
          href: 'https://maps.eox.at',
        },
      ];
  }
}

export function creditText(layer: RouteMapLayer): string {
  return routeMapCredits(layer)
    .map((c) => c.text)
    .join(' · ');
}

export const ROUTE_MAP_LAYER_LABELS: Readonly<Record<RouteMapLayer, string>> = {
  map: 'Map',
  terrain: 'Terrain',
  satellite: 'Satellite',
};

export function isRouteMapLayer(value: unknown): value is RouteMapLayer {
  return value === 'map' || value === 'terrain' || value === 'satellite';
}

export function readStoredRouteMapLayer(): RouteMapLayer {
  if (typeof localStorage === 'undefined') return DEFAULT_ROUTE_MAP_LAYER;
  try {
    const stored = localStorage.getItem(ROUTE_MAP_LAYER_STORAGE_KEY);
    return isRouteMapLayer(stored) ? stored : DEFAULT_ROUTE_MAP_LAYER;
  } catch {
    // Private windows and blocked site data throw rather than return null.
    return DEFAULT_ROUTE_MAP_LAYER;
  }
}

export function writeStoredRouteMapLayer(layer: RouteMapLayer): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ROUTE_MAP_LAYER_STORAGE_KEY, layer);
  } catch {
    // Remembering is a convenience; not remembering is not a failure.
  }
}

const EOX_SOURCE_IDS: ReadonlySet<unknown> = new Set(['terrain', 'satellite', 'labels']);

/** FR6: a MapLibre `error` event from an EOX source — fall back to the OSM layer. */
export function isTileLayerFailure(event: unknown): boolean {
  if (typeof event !== 'object' || event === null) return false;
  return EOX_SOURCE_IDS.has(Reflect.get(event, 'sourceId'));
}
