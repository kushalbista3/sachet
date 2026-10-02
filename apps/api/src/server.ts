import { env } from './config/env.js';
import { createApp } from './app.js';
import { connectMongo, disconnectMongo, isMongoConfigured } from './db/mongo.js';
import { initEarthEngine, isEarthEngineConfigured } from './ee/earthEngine.service.js';
import { candidateCards } from './services/card.service.js';
import { coverageSummaryCached } from './services/coverage.service.js';
import { overviewSummaryCached } from './services/overview.service.js';

async function main() {
  // Dependencies that are missing or failing are reported by /api/health; they do not stop the API.
  if (isMongoConfigured()) {
    await connectMongo().then(
      () => {
        console.log('[mongo] connected');
        // Warm what the first pages ask for: the first aggregation on a new connection is the slowest,
        // and a scan's stored rows (read once per process for the candidate cards) take several seconds.
        const warm = (name: string, run: () => Promise<unknown>) => run().catch((err: unknown) => console.warn(`[${name}] warm-up failed:`, err instanceof Error ? err.message : err));
        void warm('overview', () => overviewSummaryCached());
        void warm('cards', () => candidateCards());
        void warm('coverage', () => coverageSummaryCached());
      },
      (err: unknown) => console.error('[mongo] connection failed:', err instanceof Error ? err.message : err),
    );
  } else {
    console.warn('[mongo] MONGODB_URI not set — running without a database');
  }

  if (isEarthEngineConfigured()) {
    await initEarthEngine().then(
      () => console.log('[ee] initialized'),
      (err: unknown) => console.error('[ee] initialization failed:', err instanceof Error ? err.message : err),
    );
  } else {
    console.warn('[ee] EE_PROJECT_ID / EE_SERVICE_ACCOUNT_KEY_PATH not set — Earth Engine disabled');
  }

  const server = createApp().listen(env.PORT, () => {
    console.log(`[api] listening on http://localhost:${env.PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await disconnectMongo().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
