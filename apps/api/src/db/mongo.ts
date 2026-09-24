import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { ensureLakeCollection } from '../models/lake.model.js';
import { ensureMeasurementCollection } from '../models/measurement.model.js';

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
    await ensureLakeCollection();
    await ensureMeasurementCollection();
    lastError = undefined;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
