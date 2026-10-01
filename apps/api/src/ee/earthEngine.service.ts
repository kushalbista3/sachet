/**
 * The single Earth Engine boundary. All `ee.*` usage lives in this module (and
 * files under src/ee/); routes and controllers call the functions exported here.
 * The callback-style client is wrapped in promises here and nowhere else.
 */
import { readFile } from 'node:fs/promises';
import ee, { type ComputedObject } from '@google/earthengine';
import type { LakeGeometry } from '@sachet/shared';
import type { CollectionAccess } from '@sachet/shared';
import { env } from '../config/env.js';
import { CATALOG } from './catalog.js';
import { findS2Scenes, findS2ScenesByIds, listS2Scenes, measureS2Scene, type MeasurementInput, type S2SceneMeta, type S2Target, type S2SceneSearch } from './s2/measureS2.js';
import { CS_PLUS, CS_PLUS_COLLECTION, METHOD_NAME as S2_METHOD_NAME, METHOD_VERSION as S2_METHOD_VERSION, PARAMS as S2_PARAMS, S2_COLLECTION } from './s2/params.js';

const DEFAULT_TIMEOUT_MS = 20_000;
const INIT_RETRY_INTERVAL_MS = 60_000;

interface InitState {
  initialized: boolean;
  error?: string;
  lastAttemptAt?: number;
}

const state: InitState = { initialized: false };
let initInFlight: Promise<void> | null = null;

export function isEarthEngineConfigured(): boolean {
  return Boolean(env.EE_PROJECT_ID && env.EE_SERVICE_ACCOUNT_KEY_PATH);
}

export function earthEngineProject(): string | null {
  return env.EE_PROJECT_ID ?? null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function withTimeout<T>(promise: Promise<T>, ms = DEFAULT_TIMEOUT_MS, label = 'Earth Engine call'): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function readServiceAccountKey(path: string): Promise<{ client_email: string }> {
  const raw = await readFile(path, 'utf8');
  const key = JSON.parse(raw) as Record<string, unknown>;
  if (key['type'] !== 'service_account' || typeof key['client_email'] !== 'string' || !key['private_key']) {
    throw new Error('EE_SERVICE_ACCOUNT_KEY_PATH does not point to a service-account JSON key');
  }
  return key as { client_email: string };
}

function authenticate(key: object): Promise<void> {
  return new Promise((resolve, reject) => {
    ee.data.authenticateViaPrivateKey(key, resolve, (e: string) => reject(new Error(`EE authentication failed: ${e}`)));
  });
}

function initialize(project: string): Promise<void> {
  return new Promise((resolve, reject) => {
    ee.initialize(null, null, resolve, (e: unknown) => reject(new Error(`EE initialization failed: ${errorMessage(e)}`)), null, project);
  });
}

/** Authenticates with the service-account key and initializes the client. Safe to call repeatedly. */
export async function initEarthEngine(): Promise<void> {
  if (state.initialized) return;
  if (initInFlight) return initInFlight;
  if (!isEarthEngineConfigured()) {
    state.error = 'EE_PROJECT_ID and EE_SERVICE_ACCOUNT_KEY_PATH are not both set';
    throw new Error(state.error);
  }
  initInFlight = (async () => {
    state.lastAttemptAt = Date.now();
    try {
      const key = await readServiceAccountKey(env.EE_SERVICE_ACCOUNT_KEY_PATH!);
      await withTimeout(authenticate(key), DEFAULT_TIMEOUT_MS, 'EE authentication');
      await withTimeout(initialize(env.EE_PROJECT_ID!), DEFAULT_TIMEOUT_MS, 'EE initialization');
      state.initialized = true;
      delete state.error;
    } catch (err) {
      state.error = errorMessage(err);
      throw err;
    } finally {
      initInFlight = null;
    }
  })();
  return initInFlight;
}

/** Initializes if needed, retrying a failed init at most once per INIT_RETRY_INTERVAL_MS. */
async function ensureInitialized(): Promise<void> {
  if (state.initialized) return;
  const recentlyFailed = state.lastAttemptAt !== undefined && Date.now() - state.lastAttemptAt < INIT_RETRY_INTERVAL_MS;
  if (recentlyFailed && !initInFlight) throw new Error(state.error ?? 'Earth Engine not initialized');
  await initEarthEngine();
}

/**
 * Promise wrapper for ComputedObject.evaluate(). Takes a builder rather than an object
 * because constructing ee.* objects before initialization makes the client issue an
 * unauthenticated request; the builder only runs once the client is initialized.
 */
export async function evaluate<T>(build: () => unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  await ensureInitialized();
  const obj = build() as ComputedObject;
  const call = new Promise<T>((resolve, reject) => {
    obj.evaluate((result, error) => (error ? reject(new Error(error)) : resolve(result as T)));
  });
  const t0 = Date.now();
  usage.calls++;
  try {
    return await withTimeout(call, timeoutMs, 'EE evaluate');
  } catch (err) {
    usage.failures++;
    throw err;
  } finally {
    usage.totalMs += Date.now() - t0;
  }
}

/**
 * Earth Engine requests made by this process (evaluate calls only; excludes initialization
 * and map tiles). A request count and wall time, NOT compute units: EECU usage is only
 * reported by Google (Cloud Console), see README.
 */
const usage = { calls: 0, failures: 0, totalMs: 0 };
export function eeUsage() {
  return { ...usage, meanSeconds: usage.calls ? +(usage.totalMs / usage.calls / 1000).toFixed(2) : null };
}

/** Promise wrapper for ee.data.getAsset() — metadata only, no computation. */
export async function getAssetInfo(assetId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Record<string, unknown>> {
  await ensureInitialized();
  const call = new Promise<Record<string, unknown>>((resolve, reject) => {
    ee.data.getAsset(assetId, (result: Record<string, unknown> | null, error?: string) => {
      if (error) reject(new Error(error));
      else if (!result) reject(new Error('Asset not found'));
      else resolve(result);
    });
  });
  return withTimeout(call, timeoutMs, `EE getAsset(${assetId})`);
}

export interface EarthEngineHealth {
  configured: boolean;
  initialized: boolean;
  reachable: boolean;
  project: string | null;
  error?: string;
}

/** Reachability = a real server round trip (evaluating a trivial constant). */
export async function earthEngineHealth(): Promise<EarthEngineHealth> {
  const base = { configured: isEarthEngineConfigured(), project: earthEngineProject() };
  if (!base.configured) {
    return { ...base, initialized: false, reachable: false, error: 'Earth Engine not configured' };
  }
  try {
    const one = await evaluate<number>(() => ee.Number(1), 10_000);
    return { ...base, initialized: state.initialized, reachable: one === 1 };
  } catch (err) {
    return { ...base, initialized: state.initialized, reachable: false, error: errorMessage(err) };
  }
}

/** Checks read access to every catalog asset in parallel. */
export async function checkCollections(): Promise<CollectionAccess[]> {
  return Promise.all(
    CATALOG.map(async ({ key, assetId, confirmed }): Promise<CollectionAccess> => {
      try {
        const info = await getAssetInfo(assetId, 15_000);
        const assetType = typeof info['type'] === 'string' ? info['type'] : undefined;
        return { key, assetId, confirmed, accessible: true, ...(assetType ? { assetType } : {}) };
      } catch (err) {
        return { key, assetId, confirmed, accessible: false, error: errorMessage(err) };
      }
    }),
  );
}

/** Promise wrapper for ee.Image.getMapId(); returns an XYZ tile URL template. */
async function getMapTiles(build: () => unknown, visParams: Record<string, unknown>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  await ensureInitialized();
  const image = build() as { getMapId: (vis: object, cb: (m: { urlFormat?: string } | undefined, err?: string) => void) => void };
  const call = new Promise<string>((resolve, reject) => {
    image.getMapId(visParams, (mapId, error) => {
      if (error || !mapId?.urlFormat) reject(new Error(error ?? 'getMapId returned no tile URL'));
      else resolve(mapId.urlFormat);
    });
  });
  return withTimeout(call, timeoutMs, 'EE getMapId');
}

/**
 * Promise wrapper for ee.Image.getThumbURL() plus the PNG download (the download is where Earth
 * Engine computes the image). The builder returns the image and the thumbnail parameters, both
 * built after initialization. Returns the PNG bytes; the URL is temporary and not returned.
 */
export async function thumbnailPng(build: () => { image: unknown; params: Record<string, unknown> }, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Buffer> {
  await ensureInitialized();
  const { image, params } = build() as { image: { getThumbURL: (p: object, cb: (url: string | undefined, err?: string) => void) => void }; params: Record<string, unknown> };
  const call = new Promise<string>((resolve, reject) => {
    image.getThumbURL(params, (url, error) => (error || !url ? reject(new Error(error ?? 'getThumbURL returned no URL')) : resolve(url)));
  });
  const url = await withTimeout(call, timeoutMs, 'EE getThumbURL');
  const token = ee.data.getAuthToken() as string | null;
  const res = await withTimeout(fetch(url, token ? { headers: { Authorization: token } } : {}), timeoutMs, 'EE thumbnail download');
  if (!res.ok) throw new Error(`EE thumbnail download failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return Buffer.from(await res.arrayBuffer());
}

// ---- Sentinel-2 lake area measurement --------------------------------------------------

export type { MeasurementInput, S2SceneMeta, S2SceneSearch };
export { S2_METHOD_NAME, S2_METHOD_VERSION };

/** Throws if Earth Engine is not configured or cannot be initialized. */
export async function ensureEarthEngine(): Promise<void> {
  await ensureInitialized();
}

export interface S2TargetInput {
  lakeId: string;
  referenceGeometry: LakeGeometry;
  referenceAreaM2: number;
}

/** Step A: S2 granules for one UTC date over the lake, ranked; chosen is null if none acquired. */
export async function findS2ScenesForLake(lake: S2TargetInput, date: string): Promise<S2SceneSearch> {
  return findS2Scenes(evaluate, lake as S2Target, date);
}

/** Metadata only: Level-2A granules over the lake in [start, end). */
export async function listS2ScenesForLake(lake: S2TargetInput, start: string, end: string): Promise<S2SceneMeta[]> {
  return listS2Scenes(evaluate, lake as S2Target, start, end);
}

/** Batched step A for many scenes (one Earth Engine call), grouped by UTC date. */
export async function findS2ScenesForIds(lake: S2TargetInput, sceneIds: string[]): Promise<Map<string, S2SceneSearch>> {
  return findS2ScenesByIds(evaluate, lake as S2Target, sceneIds);
}

/** Steps B+C for the chosen granule; always returns a record (area or explicit no-observation). */
export async function measureS2(lake: S2TargetInput, search: S2SceneSearch): Promise<MeasurementInput> {
  return measureS2Scene(evaluate, lake as S2Target, search);
}

/** Display parameters for scene tiles; recorded here so the viewer's imagery is reproducible. */
export const S2_VIS = {
  trueColor: { bands: ['B4', 'B3', 'B2'], min: 0, max: 3000, gamma: 1.2 },
  ndwi: { min: -0.5, max: 0.5, palette: ['8c510a', 'f6e8c3', 'c7eae5', '01665e'] },
  cloud: { min: 0, max: 1, palette: ['ff00ff'] },
  snowIce: { min: 0, max: 1, palette: ['ffffff'] },
} as const;

export interface SceneTiles {
  sceneAssetId: string;
  trueColor: string;
  ndwi: string;
  /** Cloud (incl. cloud shadow): Cloud Score+ cs_cdf below the clear threshold. */
  cloudMasked: string;
  /** Snow/ice as the method defines it (bright NIR AND high snow index): never counted as water. */
  snowIce: string;
  vis: typeof S2_VIS;
}

/** XYZ tile URLs for one S2 scene. Tile URLs expire; request fresh ones per view. */
export async function s2SceneTiles(sceneId: string): Promise<SceneTiles> {
  const sceneAssetId = `${S2_COLLECTION}/${sceneId}`;
  const img = () => ee.Image(sceneAssetId);
  const [trueColor, ndwi, cloudMasked, snowIce] = await Promise.all([
    getMapTiles(img, S2_VIS.trueColor),
    getMapTiles(() => img().normalizedDifference(['B3', 'B8']), S2_VIS.ndwi),
    getMapTiles(
      () => img().linkCollection(ee.ImageCollection(CS_PLUS_COLLECTION), [CS_PLUS.band]).select(CS_PLUS.band).lt(CS_PLUS.clearMin).selfMask(),
      S2_VIS.cloud,
    ),
    getMapTiles(
      () =>
        img()
          .select('B8')
          .divide(10000)
          .gte(S2_PARAMS.snowIceNirMin)
          .and(img().normalizedDifference(['B3', 'B11']).gte(S2_PARAMS.snowIceNdsiMin))
          .selfMask(),
      S2_VIS.snowIce,
    ),
  ]);
  return { sceneAssetId, trueColor, ndwi, cloudMasked, snowIce, vis: S2_VIS };
}
