/** Minimal GeoJSON geometry types (RFC 7946, WGS84 lon/lat). */
export type Position = [number, number] | [number, number, number];

export interface PointGeometry {
  type: 'Point';
  coordinates: Position;
}

export interface PolygonGeometry {
  type: 'Polygon';
  coordinates: Position[][];
}

export interface MultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: Position[][][];
}

export type LakeGeometry = PolygonGeometry | MultiPolygonGeometry;
