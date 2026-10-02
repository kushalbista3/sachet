import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { ensureLakeCollection } from '../models/lake.model.js';
import { CandidateModel } from '../models/candidate.model.js';
import { GrowthFlagModel } from '../models/growthFlag.model.js';
import { LineageEventModel } from '../models/lineageEvent.model.js';
import { MeasurementMarkModel } from '../models/measurementMark.model.js';
import { MeasurementGeometryModel } from '../models/measurementGeometry.model.js';
import { DiscoveryScanModel } from '../models/discoveryScan.model.js';
import { DiscoveryDateModel } from '../models/discoveryDate.model.js';
import { DiscoveryBodySetModel } from '../models/discoveryBodySet.model.js';
import { DiscoveryBodyModel } from '../models/discoveryBody.model.js';
import { AnalysisRegionsModel, MethodConfigModel } from '../models/methodRefs.model.js';
import { ensureMeasurementCollection } from '../models/measurement.model.js';
import { ReviewModel } from '../models/review.model.js';
import { CandidateDiagnosticModel } from '../models/candidateDiagnostic.model.js';

let lastError: string | undefined;

export function isMongoConfigured(): boolean {
  return Boolean(env.MONGODB_URI);
}

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

export function mongoStatus() {
  return {
    configured: isMongoConfigured(),
    connected: isMongoConnected(),
    dbName: isMongoConnected() ? mongoose.connection.name : null,
    ...(lastError && !isMongoConnected() ? { error: lastError } : {}),
  };
}

/** Connects and ensures collections + indexes exist. Throws on failure. */
export async function connectMongo(): Promise<void> {
  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI is not set');
  }
  try {
    await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB, serverSelectionTimeoutMS: 10_000 });
    await ensureCollections();
    lastError = undefined;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

/** Creates every collection with its validator and indexes (idempotent). */
export async function ensureCollections(): Promise<void> {
  await ensureLakeCollection();
  await ensureMeasurementCollection();
  for (const model of [CandidateModel, LineageEventModel, GrowthFlagModel, MeasurementMarkModel, MethodConfigModel, AnalysisRegionsModel, MeasurementGeometryModel, DiscoveryScanModel, DiscoveryDateModel, DiscoveryBodySetModel, DiscoveryBodyModel, ReviewModel, CandidateDiagnosticModel]) {
    await model.createCollection();
    await model.syncIndexes();
  }
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
