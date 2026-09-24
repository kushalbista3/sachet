/**
 * The single Earth Engine boundary. All `ee.*` usage lives in this module (and
 * files under src/ee/); routes and controllers call the functions exported here.
 * The callback-style client is wrapped in promises here and nowhere else.
 */
import { readFile } from 'node:fs/promises';
import ee, { type ComputedObject } from '@google/earthengine';
import type { CollectionAccess } from '@sachet/shared';
import { env } from '../config/env.js';
import { CATALOG } from './catalog.js';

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
    ee.data.authenticateViaPrivateKey(key, resolve, (e) => reject(new Error(`EE authentication failed: ${e}`)));
  });
}

function initialize(project: string): Promise<void> {
  return new Promise((resolve, reject) => {
    ee.initialize(null, null, resolve, (e) => reject(new Error(`EE initialization failed: ${errorMessage(e)}`)), null, project);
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
export async function evaluate<T>(build: () => ComputedObject, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  await ensureInitialized();
  const obj = build();
  const call = new Promise<T>((resolve, reject) => {
    obj.evaluate((result, error) => (error ? reject(new Error(error)) : resolve(result as T)));
  });
  return withTimeout(call, timeoutMs, 'EE evaluate');
}

/** Promise wrapper for ee.data.getAsset() — metadata only, no computation. */
export async function getAssetInfo(assetId: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Record<string, unknown>> {
  await ensureInitialized();
  const call = new Promise<Record<string, unknown>>((resolve, reject) => {
    ee.data.getAsset(assetId, (result, error) => {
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
    CATALOG.map(async ({ key, assetId }): Promise<CollectionAccess> => {
      try {
        const info = await getAssetInfo(assetId, 15_000);
        const assetType = typeof info['type'] === 'string' ? info['type'] : undefined;
        return { key, assetId, accessible: true, ...(assetType ? { assetType } : {}) };
      } catch (err) {
        return { key, assetId, accessible: false, error: errorMessage(err) };
      }
    }),
  );
}
