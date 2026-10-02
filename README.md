# Sachet (सचेत)

Satellite screening of glacial lakes in the Nepal-relevant Himalaya, built on Google Earth Engine.
Sachet tracks lake area over time and flags abnormal growth for human review.

**What it is not**
- It does not forecast outbursts or their timing. Outburst triggers act over hours, and satellite revisit is days.
- It does not detect rock/ice avalanches, landslide dams or slope failures. The August 2026 Rasuwa flood
  was a rock-and-ice avalanche that dammed the Lhende Khola, not a glacial lake outburst. Sachet would not have caught it.
- It is not an alerting authority. It flags candidates for review, and nothing is issued automatically.

## Layout
```
packages/shared   @sachet/shared: TypeScript types shared by API and web
apps/api          Express + TypeScript API; all Earth Engine code lives in src/ee/
apps/web          Angular (standalone components)
```

## Setup
1. `npm install`
2. `cp apps/api/.env.example apps/api/.env` and fill in `MONGODB_URI`, `EE_PROJECT_ID`, `EE_SERVICE_ACCOUNT_KEY_PATH`.
   The service-account key stays outside the repo.
3. `npm run build -w @sachet/shared`
4. `npm run dev:api` (port 3000) and `npm run dev:web` (port 4200, which proxies `/api`).
   If port 3000 is taken, run the API with `PORT=3099 npm run dev:api` and the web app with
   `API_PORT=3099 npm run dev:web` (not `PORT`, which Angular uses for its own port).

`GET /api/health` reports MongoDB, Earth Engine reachability and per-dataset access.
`npm test` runs the unit tests (Otsu, masking and status rules, buffers and uncertainty, model validation).

## Measuring a lake (Sentinel-2)
```
POST /api/lakes/:lakeId/measurements   {"date": "YYYY-MM-DD", "sensor": "S2"}
GET  /api/lakes/:lakeId/measurements
GET  /api/measurements/:id             # full record with method parameters and water polygon
GET  /api/measurements/:id/imagery     # fresh Earth Engine tile URLs for that scene
```
Each call produces one record per scene:
- An area, with uncertainty, threshold and full provenance.
- Or an explicit "no clear observation" (`obscured`, `failed`, `below_resolution`) with a reason and no area.

A scene already measured with the same method version is never recomputed.
In the web app, open a lake at `/lakes/:lakeId` to compare the water polygon with the scene imagery. Measuring a new date there is an action: it needs the review password (see "Read-only mode").

## The lake registry
The inventory is a seed, not the universe. The registry holds lakes of three origins, and all of them are measured the same way:
- `INVENTORY`: loaded from a supplied inventory.
- `DISCOVERED`: a detected candidate that a reviewer confirmed. Its observations from before confirmation carry over, so its time series starts at first detection.
- `DERIVED`: created by a reviewed merge or split, with `mergedFrom` / `splitFrom` links. The parents are retired, and their history is kept under their own IDs.

"New water" means water that no ACTIVE registry lake monitors (`findRegistryLakesAt` in `apps/api/src/services/registry.service.ts`). It is never judged against the inventory file. A detection from a discovery scan is tested against registry lakes by outline, as the scan itself does, and gets one review-queue entry per scan body (`ingestDetection` in `apps/api/src/services/candidate.service.ts`).

Candidates wait in a review queue. Reads need no password:
```
GET  /api/candidates?status=PENDING|CONFIRMED|DISMISSED
GET  /api/candidates/cards            every candidate with its review card and its review records
GET  /api/lakes/:lakeId/card          a lake's review card
GET  /api/reviews?candidateId=…|lakeId=…   review records, oldest first
GET  /api/coverage                    what has been scanned and measured, and every kind of gap
GET  /api/lakes/:lakeId/lineage
```
Actions need the review password:
```
POST /api/reviews                  {"subject": {"kind": "candidate", "candidateId"} | {"kind": "growth_flag", "flagId"},
                                    "action": "confirm" | "dismiss" | "needs_more_data" | "note", "reviewer", "text"}
POST /api/candidates/:id/confirm   {"reviewer", "reason"}
POST /api/candidates/:id/dismiss   {"reviewer", "reason"}
POST /api/lineage/merge            {"parentLakeIds", "geometrySource": {"measurementId"}, "effectiveDate", "reviewer", "reason"}
POST /api/lineage/split            {"parentLakeId", "childGeometrySources": [...], "effectiveDate", "reviewer", "reason"}
POST /api/lakes/:lakeId/measurements  {"date"}
```
A dismissed location stays suppressed unless the water body changes: its area changes by more than `DISMISSAL_AREA_CHANGE`, or its overlap drops below `DISMISSAL_MIN_IOU`. Suppressed re-detections are logged on the dismissed candidate.

Every review action is one more record in the `reviews` collection, with the reviewer's name and the time. That collection is append-only: a record is never changed or deleted, and a review never removes evidence. Confirming a candidate adds it to the registry as a `DISCOVERED` lake; dismissing one needs a reason; "needs more data" and a note are records only. A review of a lake flag is a record only: the flag and its evidence are not changed.

Each lake and each candidate has a review card (`GET …/card`, `GET /api/candidates/cards`): measurement confidence and review priority, each High, Medium or Low with its reasons, plus the last clear observation and the gap since. The two tiers are never combined, neither is a percentage, and review priority orders a reviewer's attention: it says nothing about whether or when a lake might drain. The rules are provisional (`apps/api/config/review-tiers.json`).

### Read-only mode
The API is read-only by default. Every request that is not a read needs the review password in the `X-Sachet-Review-Password` header, and the API checks it (`apps/api/src/http/reviewGuard.ts`).
- Set `REVIEW_PASSWORD` in `apps/api/.env` (at least 8 characters; plain letters, digits and punctuation) and restart the API. While it is unset, every action is refused.
- The viewer shows "View only" in the top bar and disables every action button until the password is entered there. It keeps the password in memory only: not in its code, not in browser storage, and gone on reload.
- After 10 wrong passwords in one minute from one address, further tries are refused for that minute.
- This is one shared password that keeps the public view read-only. It is not user accounts: the reviewer's name is a free-text field, and every stored value stays readable.

## Loading a lake inventory
The `lakes` collection stays empty until a real inventory is loaded:
```
npm run load:inventory -- --file <inventory.geojson> --mapping <mapping.json> \
  --source "<dataset name and version>" --source-date YYYY-MM-DD          # dry run
npm run load:inventory -- ... --commit                                    # write
```
- The input is a GeoJSON FeatureCollection in WGS84 with Polygon or MultiPolygon features.
- `mapping.json` maps fields to the file's property names, for example
  `{"lakeId": "<id property>", "name": "<name property or null>", "basin": null, "country": null, "elevationM": null}`.

ICIMOD (2020). Potentially dangerous glacial lakes in the Koshi, Gandaki, and Karnali river basins of Nepal, the Tibet Autonomous Region of China, and India. Kathmandu: ICIMOD.
## Time series and storage (run from `apps/api`)
```
npm run timeseries -- --lake <lakeId> [--summary <file>]      # one lake, resumable
npm run timeseries-all -- --out <dir> [--exclude id,id] [--list]  # every ACTIVE lake, one at a time, resumable
npm run growth -- --lake <lakeId> --out <file>                 # growth rules (flags for review only)
npm run migrate-storage -- [--dry-run]                          # bring stored records to the current stored form
npm run export-backup -- --collection <name> --out <file.ejson.gz> [--drop]
```
- Only May–November dates are measured (`config/timeseries.json` `seasonMonths`); other dates are stored as gaps with status `not_attempted`. Exception: 261 December–April records (257 at Imja Tsho) were attempted on 24 Sep 2026 before the season rule; 90 carry an area. They stay stored; no growth flag uses them (the sustained-growth rule covers May–November only; the jump, loss and new-water checks do not filter by month).
- Method configuration and per-lake analysis regions are stored once (`method_configs`, `analysis_regions`) and referenced by content hash; water polygons are stored in `measurement_geometries` under the measurement's `_id`. `GET /api/measurements/:id` returns the fully reconstructed record.
- Earth Engine usage: the scripts count requests, not compute units. Compute (EECU) usage is in Google Cloud Console → Monitoring → Metrics Explorer ("Earth Engine Cloud Project" metrics) and quotas under IAM & Admin → Quotas & System Limits (filter "Earth Engine").
- Local backups go to `backups/` (gitignored): gzip-compressed canonical Extended JSON, verified document by document against the database when written.

## Reference data (GLO)
The lake page compares Sachet's areas with the Glacial Lake Observatory's yearly lake areas
(Rawlins et al. 2025, doi:10.5281/zenodo.17802333, CC BY 4.0). The viewer reads them from
`apps/web/public/reference/glo-yearly-areas.json`, built by a read-only script:
```
node scripts/reference/build-glo-reference.cjs \
  --gpkg <path to S2_20172024_NTB_GLOID_v1.02.gpkg> \
  [--api http://localhost:3099] [--out apps/web/public/reference/glo-yearly-areas.json]
```
- Needs Node 22.5 or later (`node:sqlite`) and the Sachet API running (it reads each lake's ICIMOD outline).
- A GLO lake is matched to a registry lake when its representative centre lies inside the lake's outline or within 200 m of it; if several do, the largest is used and the others are listed in the file.
- Re-run it after the lake registry changes, then commit the regenerated file.
- The Sachet vs GLO growth-rate summary shown on Methods & sources is published by
  `cd apps/api && npm run compare-glo -- --publish ../web/public/reference/glo-comparison.json`
  (read-only; re-run after growth rules or data change, then commit the file).

## Handover
See `docs/HANDOVER.md` for what is built, key decisions, database contents, known limits and the next step.
