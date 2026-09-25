# Sachet (सचेत) — handover

State as of **25 Sep 2026**. Read `CLAUDE.md` first: it holds the project rules (no forecasts,
provenance on every number, gaps are data, language rules, one phase at a time, UI design
rules). This file says what exists, why, and what comes next.

## What Sachet is
Satellite screening of glacial lakes in the Nepal-relevant Himalaya. It measures lake area over
time from Sentinel-2 (Google Earth Engine), flags abnormal growth **for human review**, and never
forecasts outbursts or their timing. MEAN stack: MongoDB Atlas + Express/TypeScript + Angular + Node.

## Repository
```
apps/api        Express + TypeScript API, Earth Engine processing, scripts (npm run …)
  config/       s2-method.json (thresholds), growth.json (rule set), timeseries.json, lake-names.json
  src/ee/       ALL Earth Engine code (earthEngine.service.ts + s2/); nothing else calls ee.*
  src/storage/  how measurements are stored (split params/regions/polygons) + backups
  test/         jest suites (in-memory MongoDB; no Atlas, no Earth Engine)
apps/web        Angular viewer (standalone components); public/reference = GLO reference data
packages/shared Types shared by API and viewer (build before the web app: npm run build -w @sachet/shared)
scripts/        reference/build-glo-reference.cjs (GLO data), dev/screenshot.mjs (viewer screenshots)
docs/           this file, experiments/
```

## What is built (commits on `main`)
| Phase / step | What |
|---|---|
| Phase 1 | Skeleton, Earth Engine access (service account), health endpoint |
| Phase 2 | Sentinel-2 lake area measurement, stored with full provenance |
| Phase 2.5 | Origin-independent registry: inventory lakes, candidates, promotion, dismissal with suppression, merge/split lineage |
| Method 1.1.0 → 1.2.0 | See "Method" below |
| Phase 3 | Time series (Imja first, then all 47 lakes), growth rules, GLO comparison |
| Storage refactor | Shared config/regions by hash; polygons outside the time series; 365-day buckets |
| UI Step 1 / 1b | App shell, design tokens, shared components; lake names, map scene selection, readable flags |
| UI Step 2 | Overview map (EOX Terrain Light), status styles, clustering, preview card, filters |
| UI Step 3 | Lake page: area history chart, flag evidence, flag records, measurements table, limits box |
| Post-run | Retry of failed dates, `/api/overview`, `/api/status`, `growth-all`, `compare-glo` |

## Method: `s2-mndwi-otsu@1.2.0` (current; `CURRENT_METHOD` in packages/shared)
- Sentinel-2 **Level-2A** (`COPERNICUS/S2_SR_HARMONIZED`) with **Cloud Score+** (`cs_cdf` ≥ 0.6) as the cloud mask. Level-1C and SCL paths were removed.
- Water: **MNDWI** with an **Otsu** threshold from a histogram over the lake zone (never a fixed global threshold); NDWI as a cross-check. Separability floor 0.8.
- Snow/ice = NIR ≥ 0.25 and NDSI ≥ 0.4 (never water). Lake ice if most of the clear interior is ice; partial ice cover > 5 % (kept, not used for growth).
- Terrain shadow from Copernicus DEM GLO-30. Obscuration gate before lake ice.
- **Partial** when > 10 % of the shoreline is hidden (cloud, shadow, no data, snow/ice in the outline) or water reaches the search edge; its area is a **lower bound**.
- Degraded when interior SWIR is high; near-resolution-limit lakes labelled. Multipart outlines: area of the main part, other parts reported separately. Search-edge retry ×2.
- All thresholds are provisional and recorded in each record (`config/s2-method.json`).

## Growth rules: `growth-rules@1.4.0` (`config/growth.json`, all provisional)
- Input: growth-eligible measurements only (current method, ok/partial, not invalid, not degraded, not near the resolution limit, not partial ice).
- **Sustained growth**: one May–November median per year; a year qualifies with ≥ 3 scenes and ≥ 50 % exact; ≥ 4 qualifying years in a 5-year window; Theil–Sen slope ≥ 0.01 km²/yr and ≥ 2 %/yr with a whole-year bootstrap 95 % interval above zero. Evaluated **as of the last finished May–November** (the current season is shown as "season not finished").
- **Sudden jump / loss**: same-season (±30 days) comparison with the lake's own earlier years, confirmed by 2 observations within 60 days; lower bounds never count as loss.
- **New water**: water not inside any registry lake (feeds candidates).
- Flags are stored in `growth_flags` with status `flagged_for_review`; a newer rule set supersedes older unreviewed flags (kept for audit).

## Time-series scope
- May–November only (`config/timeseries.json` `seasonMonths`); other dates are stored as gaps with status `not_attempted` / reason `not_attempted_outside_season`.
- Dates whose every granule is ≥ 95 % cloudy are stored as gaps (`not_attempted_tile_cloud`), not measured.
- Resumable: stored dates are never re-measured. `npm run timeseries-all -- --out runs/<dir>` re-runs everything and retries failures only.

## Storage layout (MongoDB Atlas, database `sachet`, cluster `cluster0.yvz9aoe`)
| Collection | Holds |
|---|---|
| `lakes` | 47 registry lakes (ICIMOD 2020 inventory), GeoJSON outlines, 2dsphere |
| `measurements` | Time-series collection (meta = lakeId+sensor, 365-day buckets): one record per scene/date, gaps included; params reference shared docs |
| `measurement_geometries` | Water polygons, keyed by the measurement `_id` |
| `method_configs`, `analysis_regions` | Method config and per-lake regions, stored once, referenced by content hash |
| `growth_flags` | Flags for review (4 open under 1.4.0, 1 superseded) |
| `measurement_marks` | Invalid marks (1: a catalog scene with a world-covering footprint) |
| `candidates`, `lineage_events` | Discovery and merge/split (empty so far) |

Contents today: **37,005** measurements under 1.2.0 (one marked invalid) + 2 under 1.0.0 (kept, excluded); 5,471 polygons; **157.8 MB of the 512 MB free tier** (`dataSize + indexSize`; 75.8 MB compressed on disk). Every current-method record is reconstructable (`GET /api/measurements/:id` resolves params and polygons).

## Results today
- **Flagged for review (sustained growth, 2021–2025):** Lower Barun +0.077 km²/yr, Imja Tsho +0.062, GL086530E28135N +0.030, GL086225E28346N +0.013. No jumps, losses or new water.
- **GLO comparison (2017–2024):** 47 compared; 32 agree within uncertainty; 1 differs marginally (Tsho Rolpa); 14 cannot be computed yet (7 with a usually hidden shoreline, 7 near the resolution limit). Published to `apps/web/public/reference/glo-comparison.json` by `npm run compare-glo -- --publish …`.
- Pitch line: *"Compared against the Glacial Lake Observatory for all 47 lakes: 32 agree within uncertainty, 1 differs marginally, and 14 can't be computed yet."*

## Key decisions and why
- **Level-2A + Cloud Score+** over Level-1C/SCL: best agreement in side-by-side tests; SCL mislabelled lake water as snow.
- **MNDWI primary**: better water/snow separation than NDWI on these lakes; NDWI kept as a cross-check.
- **Partial = lower bound, never a loss**: hidden shoreline can only hide water.
- **May–November scope**: winter scenes are mostly lake ice or lower bounds; saves Earth Engine quota.
- **Yearly May–November medians for sustained growth** (1.3.0): per-season medians left too few scenes (Imja could not be flagged). Same window as GLO.
- **Evaluate as of the last finished season** (1.4.0): a half-finished year shrank the window.
- **Storage split** (shared params by hash; polygons in their own collection; 365-day buckets): records were ~100 KB each and the free tier would not have held 47 lakes. Migrations were verified record by record.
- **Method 1.3.0 (valley test for borderline separability) not adopted**: it could not tell dim ice from open water on Tsho Rolpa and Imja. Not-separable records keep their scene ID and score so a later fix can re-measure only them.
- **Upper bounds for partial measurements deferred**: see `docs/experiments/2026-09-25-upper-bounds-for-partial-measurements.md`.
- **Lake names** from ICIMOD 2020 Table 5.6 in `apps/api/config/lake-names.json`, applied on read (no database write).
- **No new packages during long runs**: icons are inlined lucide SVGs; fonts from Google Fonts.

## Known issues and limits
- **14 of 47 lakes have no computable growth rate** (7 hidden shoreline, 7 near resolution limit). These include lakes GLO shows growing fast.
- **Borderline "not separable" scenes**: ~10 % of attempted scenes at Tsho Rolpa (mostly May–June) fail the 0.8 separability floor although water is clearly distinct; May–June coverage is thin there.
- Tsho Rolpa differs marginally from GLO (+0.005 vs +0.012 km²/yr).
- **No scheduled monitoring** yet (Agenda not built); the top bar says so. Runs are started by hand.
- **No authentication**; reviewer is free text. No review workflow in the UI yet (flags show "Not reviewed yet").
- **Coverage page** is an honest empty state; not built.
- Candidates/discovery pipeline exists server-side but **no scanner** feeds it (next phase).
- The inventory's `country` field is shown as given ("China" for lakes on the Tibetan side).
- EOX Terrain Light basemap: attribution shown; licence terms not verified for public/commercial use.
- `apps/api/.env` holds `PORT=3000`, but PostgreSQL on this machine uses 3000, so the API was run with `PORT=3099` and the viewer with `API_PORT=3099`.

## Running it
Node 24 (the `node:sqlite` GLO script needs ≥ 22.5). From the repo root:
```
npm install
npm run build -w @sachet/shared
cp apps/api/.env.example apps/api/.env      # then fill in (see below)
cd apps/api && PORT=3099 npm run dev        # API
cd apps/web && API_PORT=3099 npx ng serve --port 4200   # viewer
cd apps/api && npm test                     # 21 suites, in-memory MongoDB; uses /opt/homebrew/bin/mongod or MONGOMS_SYSTEM_BINARY
```
`.env` needs `PORT`, `MONGODB_URI` (Atlas SRV string), `EE_PROJECT_ID` (`sachet-509601`) and
`EE_SERVICE_ACCOUNT_KEY_PATH` (**absolute path** to the service-account JSON key; update it on a
new machine). The key file must never be committed (`.gitignore` covers it).

Useful commands (in `apps/api`): `timeseries`, `timeseries-all`, `growth`, `growth-all`,
`compare-glo`, `mark-invalid`, `migrate-storage`, `export-backup`, `load:inventory`.
Screenshots: `node scripts/dev/screenshot.mjs <outDir> "<path>|1440|900|name.png|120000"`.

## Next step: Phase 4.5, discovery of new lakes
The inventory is a seed, not the universe (CLAUDE.md). Already in place: the `candidates`
collection and service (`apps/api/src/services/candidate.service.ts`: ingestion, dismissal with
suppression, promotion to a DISCOVERED lake carrying its observations), lineage, the new-water
growth rule, and a Candidates page (empty state).
To build: a scanner that finds water bodies not in the registry across high-altitude Nepal and
its transboundary upstream catchments and feeds credible ones to `ingestDetection()` for human
review. Start, per the working rules, by proposing the plan (area of interest, detection method
and filters, false-positive controls, Earth Engine cost) and asking before adding any data
source that CLAUDE.md does not name. One phase at a time; commit as "Phase 4.5: <name>" and stop.
