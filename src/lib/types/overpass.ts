/**
 * An Overpass API element as `out geom` returns it: the raw OSM input every
 * route and landscape parser reads (#1764 FR1.2: moved out of
 * `adapters/routeEnrichmentService`, which re-exports it).
 */
export interface OverpassGeometryPoint {
  lat: number;
  lon: number;
}

export interface OverpassElement {
  type: string;
  id?: number;
  lat?: number;
  lon?: number;
  bounds?: {
    minlat: number;
    minlon: number;
    maxlat: number;
    maxlon: number;
  };
  geometry?: OverpassGeometryPoint[] | undefined;
  /** A way's node ids, parallel to `geometry` under `out geom` (#1323: bridge approaches). */
  nodes?: number[];
  tags?: Record<string, string>;
  /** Relation members, each with its own geometry under `out geom` (#493). */
  members?: Array<{
    type: string;
    ref: number;
    role: string;
    geometry?: OverpassGeometryPoint[];
  }>;
}
