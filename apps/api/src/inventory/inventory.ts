/**
 * Validation and mapping of a supplied glacial lake inventory (GeoJSON FeatureCollection, WGS84).
 * Nothing here invents attributes: unmapped or empty fields become null.
 */
import { DERIVED_ID_PREFIX, DISCOVERED_ID_PREFIX, type LakeGeometry } from '@sachet/shared';

/** Maps Lake fields to property names in the inventory file. Only lakeId is required. */
export interface InventoryMapping {
  lakeId: string;
  name?: string | null;
  basin?: string | null;
  country?: string | null;
  elevationM?: string | null;
}

export interface MappedLake {
  lakeId: string;
  sourceFeatureId: string;
  name: string | null;
  basin: string | null;
  country: string | null;
  elevationM: number | null;
  referenceGeometry: LakeGeometry;
}

/** Prefixes reserved for IDs Sachet generates (discovered / derived lakes). */
export const RESERVED_ID_PREFIXES = [DISCOVERED_ID_PREFIX, DERIVED_ID_PREFIX] as const;

export interface Rejection {
  index: number;
  lakeId?: string;
  reason: string;
}

const WGS84_CRS_NAMES = new Set([
  'urn:ogc:def:crs:OGC:1.3:CRS84',
  'urn:ogc:def:crs:OGC::CRS84',
  'EPSG:4326',
  'urn:ogc:def:crs:EPSG::4326',
]);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseMapping(raw: unknown): InventoryMapping {
  if (!isObject(raw) || typeof raw['lakeId'] !== 'string' || raw['lakeId'].trim() === '') {
    throw new Error('Mapping must be a JSON object with a non-empty "lakeId" property name');
  }
  const allowed = new Set(['lakeId', 'name', 'basin', 'country', 'elevationM']);
  for (const [k, v] of Object.entries(raw)) {
    if (!allowed.has(k)) throw new Error(`Mapping has unknown key "${k}"`);
    if (v !== null && typeof v !== 'string') throw new Error(`Mapping value for "${k}" must be a property name or null`);
  }
  return raw as unknown as InventoryMapping;
}

/** Checks the top-level structure and CRS. Throws on anything but a WGS84 FeatureCollection. */
export function assertFeatureCollection(raw: unknown): unknown[] {
  if (!isObject(raw) || raw['type'] !== 'FeatureCollection' || !Array.isArray(raw['features'])) {
    throw new Error('Inventory must be a GeoJSON FeatureCollection with a "features" array');
  }
  const crs = raw['crs'];
  if (crs !== undefined) {
    const name = isObject(crs) && isObject(crs['properties']) ? crs['properties']['name'] : undefined;
    if (typeof name !== 'string' || !WGS84_CRS_NAMES.has(name)) {
      throw new Error(
        `Inventory CRS ${JSON.stringify(name ?? crs)} is not WGS84. Reproject with: ogr2ogr -f GeoJSON -t_srs EPSG:4326 out.geojson in.shp`,
      );
    }
  }
  return raw['features'];
}

function checkRing(ring: unknown, where: string): string | null {
  if (!Array.isArray(ring) || ring.length < 4) return `${where}: ring needs at least 4 positions`;
  for (const p of ring) {
    if (!Array.isArray(p) || p.length < 2 || p.length > 3 || !p.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      return `${where}: invalid position ${JSON.stringify(p)}`;
    }
    const [lon, lat] = p as [number, number];
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      return `${where}: position ${JSON.stringify(p)} is outside WGS84 lon/lat range`;
    }
  }
  const first = ring[0] as number[];
  const last = ring[ring.length - 1] as number[];
  if (first[0] !== last[0] || first[1] !== last[1]) return `${where}: ring is not closed`;
  return null;
}

function checkGeometry(geom: unknown): string | null {
  if (!isObject(geom)) return 'missing geometry';
  const coords = geom['coordinates'];
  if (geom['type'] === 'Polygon') {
    if (!Array.isArray(coords) || coords.length === 0) return 'Polygon has no rings';
    for (const [i, ring] of coords.entries()) {
      const err = checkRing(ring, `ring ${i}`);
      if (err) return err;
    }
    return null;
  }
  if (geom['type'] === 'MultiPolygon') {
    if (!Array.isArray(coords) || coords.length === 0) return 'MultiPolygon has no polygons';
    for (const [j, poly] of coords.entries()) {
      if (!Array.isArray(poly) || poly.length === 0) return `polygon ${j} has no rings`;
      for (const [i, ring] of poly.entries()) {
        const err = checkRing(ring, `polygon ${j} ring ${i}`);
        if (err) return err;
      }
    }
    return null;
  }
  return `geometry type ${JSON.stringify(geom['type'])} is not Polygon or MultiPolygon`;
}

function optionalString(props: Json, key: string | null | undefined): string | null {
  if (!key) return null;
  const v = props[key];
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function optionalNumber(props: Json, key: string | null | undefined): number | null {
  const s = optionalString(props, key);
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Validates and maps every feature. Features sharing a lakeId are all rejected (ambiguous). */
export function mapFeatures(features: unknown[], mapping: InventoryMapping): { lakes: MappedLake[]; rejected: Rejection[] } {
  const rejected: Rejection[] = [];
  const candidates: { index: number; lake: MappedLake }[] = [];

  features.forEach((f, index) => {
    if (!isObject(f) || f['type'] !== 'Feature') {
      rejected.push({ index, reason: 'not a GeoJSON Feature' });
      return;
    }
    const props = isObject(f['properties']) ? f['properties'] : {};
    const lakeId = optionalString(props, mapping.lakeId);
    if (!lakeId) {
      rejected.push({ index, reason: `missing ID property "${mapping.lakeId}"` });
      return;
    }
    const geomError = checkGeometry(f['geometry']);
    if (geomError) {
      rejected.push({ index, lakeId, reason: geomError });
      return;
    }
    const reserved = RESERVED_ID_PREFIXES.find((p) => lakeId.startsWith(p));
    if (reserved) {
      rejected.push({ index, lakeId, reason: `ID uses the prefix "${reserved}" reserved for lakes Sachet generates` });
      return;
    }
    const referenceGeometry = f['geometry'] as unknown as LakeGeometry;
    candidates.push({
      index,
      lake: {
        lakeId,
        sourceFeatureId: lakeId,
        name: optionalString(props, mapping.name),
        basin: optionalString(props, mapping.basin),
        country: optionalString(props, mapping.country),
        elevationM: optionalNumber(props, mapping.elevationM),
        referenceGeometry: { type: referenceGeometry.type, coordinates: referenceGeometry.coordinates } as LakeGeometry,
      },
    });
  });

  const counts = new Map<string, number>();
  for (const { lake } of candidates) counts.set(lake.lakeId, (counts.get(lake.lakeId) ?? 0) + 1);
  const lakes: MappedLake[] = [];
  for (const { index, lake } of candidates) {
    if ((counts.get(lake.lakeId) ?? 0) > 1) {
      rejected.push({ index, lakeId: lake.lakeId, reason: 'duplicate lakeId in file' });
    } else {
      lakes.push(lake);
    }
  }
  rejected.sort((a, b) => a.index - b.index);
  return { lakes, rejected };
}
