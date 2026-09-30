# Sachet (सचेत) — handover

State as of **30 Sep 2026**. Read `CLAUDE.md` first: it holds the project rules (no forecasts,
provenance on every number, gaps are data, language rules, one phase at a time, UI design
rules). This file says what exists, why, and what comes next.

## What Sachet is
Satellite screening of glacial lakes in the Nepal-relevant Himalaya. It measures lake area over
time from Sentinel-2 (Google Earth Engine), flags abnormal growth **for human review**, and never
forecasts outbursts or their timing. MEAN stack: MongoDB Atlas + Express/TypeScript + Angular + Node.

## Repository
```
apps/api        Express + TypeScript API, Earth Engine processing, scripts (npm run …)
  config/       s2-method.json (thresholds), growth.json (rule set), timeseries.json, lake-names.json,
                discovery.json (discovery scan, all provisional)
  reference/    glo-lakes.json (every GLO lake centre, for the discovery cross-check)
  src/ee/       ALL Earth Engine code (earthEngine.service.ts + s2/ + discovery/); nothing else calls ee.*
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
| Phase 4.5 (in progress) | Discovery scanner for one tile; candidates and review pages show discovery evidence; resumable per-(date, body) cache; full Imja scan (dry run). See "Phase 4.5" sections |
| Phase 4.6b (in progress) | Discovery recall: discovery-scan 0.4.0 settings and Imja dry run; 0.5.0 season rule (classification only) with offline reclassification (`reclassify-discovery`). See "Phase 4.6b" sections |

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
| `discovery_scans` | One append-only record per tile scan: params, scene counts, every body and the filter that removed it, Earth Engine usage (new; none stored yet — only locate-only runs so far) |
| `discovery_dates` | Per tile and date of a discovery scan: per body (by geometry key) its Otsu threshold and pixel counts, plus Earth Engine failures; keyed by inputs (see "Phase 4.5: resumable per-date step") |
| `discovery_bodies` | Each followed body's footprint and lake zone, once per geometry key |
| `discovery_body_sets` | Legacy (format 2): two body sets from 28–29 Sep, kept as provenance; no longer written |

Contents today: **37,005** measurements under 1.2.0 (one marked invalid) + 2 under 1.0.0 (kept, excluded); 5,471 polygons; **157.8 MB of the 512 MB free tier** (`dataSize + indexSize`; 75.8 MB compressed on disk). Every current-method record is reconstructable (`GET /api/measurements/:id` resolves params and polygons).
With the discovery collections, Atlas holds **218.8 MB** (30 Sep, after the discovery cleanup; `npm run storage-stats`).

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
- Discovery (dry runs only; nothing stored as a candidate or sent to review): the 0.4.0 Imja scan,
  reclassified offline under **discovery-scan 0.5.0**, re-finds **33 of the 46 GLO lakes > 0.028 km²**
  and flags 40 bodies for review (5 unmapped, no EMERGING). 13 GLO lakes are still missed:
  separability (5), the merged body next to Imja (3), frozen dates (1), matches that were
  land-inflated before 0.4.0 (3), and one lake (B108) whose only water dates are in winter. See "Phase 4.6b: discovery-scan 0.5.0". No tiling of the whole area of interest yet.
- Earth Engine returned very slightly different lake-zone histograms for identical inputs on 65 of 17,898 (date, body) pairs (separability ±0.025, thresholds and counts identical); a zone near the 0.8 separability floor could flip between runs.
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
cd apps/api && npm test                     # 25 suites, in-memory MongoDB; uses /opt/homebrew/bin/mongod or MONGOMS_SYSTEM_BINARY
```
`.env` needs `PORT`, `MONGODB_URI` (Atlas SRV string), `EE_PROJECT_ID` (`sachet-509601`) and
`EE_SERVICE_ACCOUNT_KEY_PATH` (**absolute path** to the service-account JSON key; update it on a
new machine). The key file must never be committed (`.gitignore` covers it).

Useful commands (in `apps/api`): `timeseries`, `timeseries-all`, `growth`, `growth-all`,
`compare-glo`, `scan-tile`, `repeat-locate`, `mark-invalid`, `migrate-storage`, `export-backup`, `load:inventory`,
`storage-stats`, `migrate-discovery-dates`, `reclassify-discovery`.
Screenshots: `node scripts/dev/screenshot.mjs <outDir> "<path>|1440|900|name.png|120000"`.

## Phase 4.5 status: discovery of new lakes (in progress)
The inventory is a seed, not the universe (CLAUDE.md). Existing pieces: the `candidates`
collection and service (`candidate.service.ts`: ingestion, dismissal with suppression, promotion
to a DISCOVERED lake), lineage, the new-water growth rule.

**Added:**
- `config/discovery.json` (`discovery-scan@0.3.0`, all provisional): 0.25° tiles, scan above
  3,500 m (Copernicus DEM GLO-30), locate at 20 m, min area 0.01 km², max mean slope 12°, river =
  MERIT Hydro `upa` ≥ 50 km² AND compactness < 0.2, frozen/partly-frozen shares, perennial-ice
  glacier adjacency (150 m; debris-covered ice NOT detected), EMERGING (≥ 3 consecutive water
  scenes, growth beyond combined uncertainty), STABLE_NEW (water in ≥ 3 years), GLO match 200 m.
- Two steps: a fixed permissive **locating** rule (MNDWI > 0 and NIR < `nirMax`, seed in ≥ 3
  scenes and ≥ 50 % of clear scenes inside a 90-day window) decides only *where to look*; every
  water decision and area then comes from the per-date lake-zone **Otsu** threshold with the
  current method's masking. Tile-wide Otsu was never separable (tested 2023, Imja tile).
- Code: `src/ee/discovery/scanTile.ts` (EE), `src/analysis/discovery.ts` (rules),
  `src/services/discovery.service.ts` (pipeline, one retry per timed-out locate chunk),
  `src/models/discoveryScan.model.ts`, `src/scripts/scanTile.ts` (`npm run scan-tile -- --lake <id>
  [--locate-only] [--nir-max N] [--estimate] [--dry-run] [--out f.json]`), `test/discovery.test.ts`.
- Candidate model/shared type gain a `discovery` field (scan, observation summary incl. frozen and
  obscured dates, GLO match, locating params); list sorted EMERGING then STABLE_NEW, oldest first
  (review order, not a ranking).
- Viewer: Candidates page table with discovery evidence; Review page "New water to review" section.
- `build-glo-reference.cjs --lakes-out` writes `apps/api/reference/glo-lakes.json`.

**First run: Imja tile `T86.75E27.75N`, locate-only, `nirMax` 0.25** (`runs/discovery/locate-nir0.25.{log,json}`):
- 637 dates (4 skipped as ≥ 95 % cloudy), 2016–2026; 22 half-year chunks; 26 EE requests, 2 timeouts
  (both succeeded on retry). Wall time 243 min, but the Mac slept for most of it; locating took
  ~14 min and the local merge step is the slow part.
- 27,025 outlines → 1,797 merged bodies → removed: 1,546 steep, 27 in registry, 10 river →
  **214 bodies to follow through time** (63 at a GLO lake, 151 not; 54 ≥ 0.028 km²).
- Locating check: registry 6/6, GLO lakes > 0.028 km² 46/46.
- These are NOT candidates: the per-date Otsu, frozen, glacier and EMERGING/STABLE_NEW steps
  have not run yet. Some bodies are below the 0.01 km² floor at the locate stage; the later steps apply it.
- The 0.25 run's long wall time was the Mac sleeping, not the work itself.

**Second run: same tile, locate-only, `nirMax` 0.15** (`runs/discovery/locate-nir0.15.{log,json}`):
- 3.8 min end to end; 24 EE requests, 0 failures (mean 15 s vs 75 s at 0.25).
- 13,525 outlines → 1,252 bodies → removed: 1,039 steep, 28 in registry, 0 river →
  **185 bodies to follow** (73 at a GLO lake; 51 ≥ 0.028 km²). Locating check again 6/6 and 46/46.
- 0.25 vs 0.15 overlap is small by a rough centroid match (within 200 m): only ~65 bodies are
  found by both; 147 are 0.25-only and 120 are 0.15-only. Centroids move when merged shapes differ,
  so this understates the overlap; compare by outline intersection before choosing `nirMax`.
- An earlier 0.15 attempt (before the retry was added) crashed with a Node timer error.

**Outline-overlap comparison (0.1.0):** both settings locate all 6 registry lakes and 46/46 GLO
lakes > 0.028 km², but at 0.25 the chained merge joined lakes to kilometres of wet snow (largest body
9 km, 1,742 pieces) and the mean-slope filter then removed 4 GLO lakes that 0.15 kept. Decision:
keep `nirMax` 0.25 (the method's snow/ice NIR limit; finding every lake matters more than extras,
since the per-date Otsu removes false ones) and fix the merge.

**0.2.0 changes:** an outline joins a body only if it overlaps the body's LARGEST outline (no
chaining); the steep filter uses the pixel-weighted median of the outlines' median slopes
(`maxMedianSlopeDeg`, 12°); locate-only reports every body's outlines and fate, and whether each
registry and GLO lake survived the filters. Merge now takes seconds (was ~20 min).
Acceptance run (`runs/discovery/v0.2-locate-nir0.25.*`): 27,031 outlines → 2,729 bodies → 343 to
follow; registry 6/6 survive; **GLO 44/46 survive — acceptance NOT met**. The two lost
(GLO_86.89786_27.88618, 0.057 km²; GLO_86.79328_27.89079, 0.037 km²) lie inside a single located
outline that is itself a connected patch of lake + wet snow (4.4 km² and 1.3 km²), so their own
outlines join that body. An offline test of an extra rule (join only if the outline is ≥ 20 % of
the largest outline's area) gives both lakes their own body; not adopted, awaiting decision.
Full scan NOT run; no candidates stored.

**Reproducibility:** repeating a locate chunk with identical inputs gives identical outlines
(`npm run repeat-locate`, sequential and concurrent), after normalising each ring's start vertex
(Earth Engine sometimes starts the same ring at a different vertex; `canonicalRings`). Earth
Engine best-effort/automatic scaling is not involved (fixed 20 m scale, no bestEffort). The one
observed difference (0.25 run at 09:07 UTC vs 13:24 UTC on 25 Sep: 2 of 22 chunks changed, 27,025
→ 27,030 outlines, 1,797 → 1,799 bodies, 214 to follow in both) coincides with Earth Engine
re-versioning every Level-2A and Cloud Score+ image in these chunks at 13:15–13:20 UTC; the 0.15
runs either side matched exactly. Correlated, not proven. Earth Engine cannot pin a collection
version, so every scan now records the inputs' latest `system:version` (S2 and Cloud Score+) and
image counts. 5 of 2,495 granules in the Imja tile have no Cloud Score+ image (treated as cloud).
**Correction (29 Sep):** `system:version` is not a per-image content version. On 28 Sep every
image in both collections over the Imja tile (2,515 Level-2A) carried one and the same value, and
it moved from ~20:21 to ~21:21 UTC with no content change: the locate step reproduced exactly
(27,309 outlines, 485 bodies, same body-set hash). The 25 Sep "re-versioning" was most likely the
same kind of routine restamp, so it does not explain the 2 changed chunks; that difference is
unexplained. Content is identified by the Level-2A `PRODUCT_ID` (processing baseline + ESA
generation time) and the Cloud Score+ `DATE_PRODUCT_GENERATED` / `MODEL_VERSION`.

**Labels:** discovery candidates carry `discovery.inventory`: "Not in GLO or Sachet's registry"
(listed first in review) or "Known lake (in GLO), not yet in Sachet's registry". Other
inventories (e.g. the full ICIMOD inventory) are not loaded or checked.

**0.3.0 (current):** the 2 GLO lakes lost in 0.2.0 sat inside one located outline of lake + wet
snow. A 20 % size-ratio merge rule was rejected (a lake growing from a small pond would be split,
breaking the growth history EMERGING needs). Instead the steep filter is applied to EACH located
outline (its median slope, computed in the same Earth Engine call) before merging. Also: all
discovery reductions now run in the tile's UTM zone (without a crs Earth Engine reduced the mosaic
in degrees: "20 m" pixels were ~17.7 × 20 m and discovery areas would have been ~13 % too large;
the stored lake measurements use the scene's UTM projection and are not affected); pixel counts
are exact integers (an area-derived count flipped pieces across the size floor); hole order is
normalised too. `repeat-locate`: 4/4 and 3/3 identical runs.
**Acceptance (Imja tile, 0.25, UTM):** 27,309 outlines located, 22,641 dropped as steep, 4,668
merged into 557 bodies → 485 to follow. **Registry 6/6 and GLO > 0.028 km² 46/46 survive.** The
full scan's own locate step reproduced these counts exactly.

**Full scan: not completed (twice).** The per-date step (lake-zone Otsu histograms + counts for
485 bodies, one date per request, 4 in flight) runs at ~27 min per 50 dates, i.e. ~5.5 h for 633
dates. Run 1 aborted at 50/633 (a request cut off mid-response); run 2, with 2 retries per request,
aborted at ~120/633 when one date (2019-12-24) failed 3 times (Earth Engine "Please try again",
then two 280 s timeouts). Nothing is kept between dates, so each abort lost all work. No
candidates stored; both scan records carry the error. Earth Engine also returned HTTP 502 twice.

**Resumable per-date step (done; see below).** Batch exports were not evaluated (maintainer: not now).

## Phase 4.5: resumable per-date step (record format 3: per-body keys)
The per-date step (lake-zone histogram → Otsu in Node → pixel counts at that threshold) is stored
per **(date, body)** as soon as it is computed, and a rerun computes only the missing pairs.
- **A body is its geometry.** `discovery_bodies` stores each followed body once, `_id` = the first
  16 hex characters of the SHA-256 of its canonical `{ footprint, zone }`. Scan-local IDs (B1…Bn)
  are for display only; each scan record lists them (`bodies.followed: [{ id, bodyKey }]`).
  - Why: on 29 Sep one Level-2A date left the catalog and one 2021 locate chunk changed. Locating
    then gave 481 bodies instead of 485, and under format 2 (keyed by body set) nothing stored
    was reused, although the two sets share 471 identical geometries.
- **Atlas, `discovery_dates`**: one record per tile, date and `dateKey`.
  - `rows: [{ bodyKey, threshold, separability, water, clear, snow, obscured, total }]`. Pairs
    computed later for new bodies are pushed onto the same record.
  - `failures`: each Earth Engine failure after retries, with its stage, error, attempts and the
    number of bodies it left without a result, kept after a later success. Such pairs are a gap,
    never an abort. They become `no_result`, which neither extends nor breaks an EMERGING run,
    and are counted in the candidate summary (`noResultScenes`). The viewer does not show it yet.
- **Keys**:
  - `histKey` hashes the tile, the date, each granule's Level-2A `PRODUCT_ID` and Cloud Score+
    `DATE_PRODUCT_GENERATED` + `MODEL_VERSION`, the S2 method version and its
    masking/resolution/histogram parameters.
  - `dateKey` adds the discovery config version and the Otsu parameters.
  - Neither depends on the other bodies. Any change is a miss, and old records stay.
  - History: format 1 keyed on `system:version` (a catalog-wide restamp, see "Correction" above)
    and never matched a rerun; format 2 keyed on the body set.
- **Histograms on local disk, not Atlas** (maintainer decision): one gzip JSON per computation
  (tile, date, the bodies computed together), bodies listed by key, trimmed to non-zero bins:
  `runs/discovery/histograms/<tile>/<date>_<sha16>.json.gz` (`DISCOVERY_HISTOGRAM_DIR` overrides).
  - The record's `histogramFiles` keeps each file's path, size, SHA-256 and body keys.
  - A file is reused for any body it holds when its hash matches: after a counts-stage failure,
    or when only the Otsu parameters change (recalibrating the separability floor needs no
    Earth Engine histograms).
  - A missing or altered file → Earth Engine is asked again, for those bodies only.
  - Below 1 GiB free disk the file is not written, the record says `low_disk`, and the scan goes on.
  - `runs/` is not in git and not backed up: losing it only costs Earth Engine requests.
- **Stopping**: Ctrl-C / SIGTERM lets the dates in flight finish and be stored, then the scan
  record says "interrupted by operator …". A second signal exits at once. Rerun the same command
  to continue.
- **What still forces a recompute**: a date whose inputs changed (a reprocessed product, a new
  Cloud Score+ model), new bodies, or new method parameters. A fixed `--end` still keeps the
  date list stable across a resume.
- **Migration**: `npm run migrate-discovery-dates -- --body-set <hash> [--dry-run]` converts one
  stored body set's format-2 records.
  - Body keys come from the stored body set; histogram files are re-encoded with body keys.
  - It writes and verifies the new records (value by value) and files, and **never deletes**. It
    reports what the delete step would remove.
  - The delete step is separate and runs only on the maintainer's go-ahead, after a backup:
    `--delete-old [--dry-run]`. It deletes that set's format-2 records and old files only if every
    one has a verified format-3 counterpart; otherwise nothing is deleted.
  - `--compare <hash>` (read-only) checks another stored body set's rows against the migrated ones
    for the same geometry and inputs.
- `npm run storage-stats`: dataSize/indexSize per collection and the total against 512 MB.

**Resume test (Imja tile, 28 Sep, `--dry-run --end 2026-09-29`, logs `runs/discovery/resume-*.log`):**
- **First attempt failed, and exposed the `system:version` problem.** The key used
  `system:version`, and the catalog was restamped between runs (`resume-1`/`resume-2`), so run 2
  reused none of run 1's 24 dates. The keys were switched to product identifiers (record format 2).
- **Retest with format 2:**
  - `resume-3` stored 24 dates (20 + 4 in flight after Ctrl-C), 0 gaps. Record: "interrupted by
    operator after 24 of 634 dates".
  - `resume-4`, the same command: "24 already stored (skipped), 610 to compute". It computed 14
    new dates, then stopped the same way.
  - All 24 earlier records are unchanged (same `_id`, `computedAt`, file hash); no date has two
    records; 0 gaps.
  - All 38 histogram files match their recorded SHA-256.
  - Earth Engine requests: 73 in `resume-3` (25 for locating etc. + 2 × 24 dates); 53 in
    `resume-4` (the same 25 + 2 × 14 new dates only).
  - Locating reproduced exactly in all four runs (27,309 outlines, 485 bodies, same body-set hash).
- **Speed:** about 20 dates per 7–10 min with 4 in flight → roughly 3.5–5 h for the full 634 dates.
- **Storage, measured:**
  - One date record is 61.4 KB in Atlas (485 bodies), so the full tile is ~39 MB.
  - The body set is one 4.2 MB document (estimate was ~1.6 MB).
  - Histogram files average 48.9 KB per date, so the full tile is ~31 MB on disk.
  - Atlas total after the test: 159.5 of 512 MB (31.2 %). The full Imja scan will add ~35 MB more.
- **Left from the failed first attempt:**
  - **Deleted on 29 Sep (maintainer decision)**, because they are cache entries that can never be
    reused: the 36 format-1 `discovery_dates` records (tile `T86.75E27.75N`, written 21:20–21:41
    UTC on 28 Sep), their 36 histogram files, and 2 files the same attempt wrote without records
    (`2017-03-29_fdf726e11fe7`, `2017-04-18_811c29b94756`, from the run stopped with a second
    Ctrl-C). That was 38 files, 1.99 MB.
  - The deletion script checked the exact count and time window first. Afterwards: 0 format-1
    records, 38 format-2 records and 38 files, all matching their recorded SHA-256.
  - Scan records were not touched. The run-2 scan record still has no `finishedAt`: it was
    stopped with a second Ctrl-C, which exits without writing the record.
- The full scan did **not** start from these 38 dates: the body set had changed overnight (see below).

## Phase 4.5: full Imja scan (29 Sep), per-body migration, resume
**Scan 1** (01:47–09:50 UTC, format-2 code, `runs/discovery/full-imja-1.log`):
- Detached with `nohup caffeinate`, `--dry-run --end 2026-09-29`. Free disk was 1.2 GiB, so
  the pip and Homebrew download caches were cleared first (maintainer decision) → 3.2 GiB.
- **Body set changed overnight:** Earth Engine dropped one Level-2A granule-date (638 → 637
  dates; 2,499 → 2,498 granules, between Jul and Sep 2026), and the Jul–Dec 2021 locate chunk
  gave 1,611 outlines instead of 1,630 from the same 54 dates. That gave 481 bodies instead of
  485, so none of the 38 stored dates were reused (format 2 keys on the body set). The two sets
  share 471 identical geometries.
- All 633 dates computed; **4 gaps** (2023-11-18, 11-23, 11-28, 12-03).
  - They fell during a local network outage (06:01–06:46 UTC: DNS failures for both Earth
    Engine and Atlas). Retries of the same date ran ~30–40 min apart instead of ~5, so the Mac
    probably slept despite `caffeinate`.
  - The 2023-11-18 gap record itself could not be written (Atlas unreachable).
  - Earth Engine was also intermittently slow: timeouts, "socket hang up", "Internal error",
    "Unknown reference to value named ''".
- Classification: 61 candidates (2 EMERGING). Then the scan **crashed in the evidence-outline
  step**: `evidenceOutlines` passed each footprint through a server-side `ee.List`, where it
  becomes a Dictionary and `reduceRegion` rejects it. This step had never run before.
  - Fixed: each request is built client-side.
  - Checked live on 2 stored pairs: outline pixel counts 2,847 and 5,478 vs the counts step's
    2,847 and 5,477.6.
  - Note: the counts step's `sum` weights edge pixels fractionally; the outline's `count` does
    not.

**Per-body keys (record format 3), backup, migration, delete** (maintainer requirement and decisions):
- **Backup first**, verified document by document:
  `backups/pre-discovery-migration-2026-09-29/discovery_dates.ejson.gz` (670 documents, 7.0 MB,
  sha256 `c328ba1f…`) and `discovery_body_sets.ejson.gz` (2 documents, 1.6 MB, sha256 `3294a8b5…`).
- **Migration** of the 29 Sep body set `c5e3299d03d1…`:
  - 632 format-2 records (629 ok, 3 gaps) → format 3; 302,549 rows (629 × 481); 0 skipped.
  - 629 histogram files re-encoded with body keys (28.7 MB); every record verified value by value.
- **Delete step**, run on the maintainer's go-ahead after its own check (every record had a
  verified counterpart): deleted 632 format-2 records and 631 old histogram files (25.8 MB).
  The 28 Sep set's 38 format-2 records and files are untouched (inert).
- **Consistency (28 Sep vs 29 Sep scans, same geometry, same date, same inputs):** 17,898 pairs
  (38 dates × 471 shared bodies).
  - 17,833 identical (99.64 %). The other 65 differ **only in the separability score**, by up
    to 0.025, on zones whose histograms were not separable either time.
  - No threshold and no pixel count changed. Earth Engine returned very slightly different
    histograms for identical inputs on those 65. None crossed the 0.8 floor, but a zone near the
    floor could.

**Scan 2 (resume, format-3 code, `runs/discovery/full-imja.log`), from 12:50 UTC:**
- Locating found the same 481 geometries (all known, 0 new).
- **302,068 pairs reused, 2,405 computed (5 dates × 481):** the 4 gap dates, plus 1 date whose
  inputs changed. Earth Engine now has Cloud Score+ images for 2 granules that had none
  (2,490 → 2,492), so that date's key changed and it was correctly recomputed.
- The scan finished in 16.5 min: 48 Earth Engine requests, **0 gaps**, evidence outlines OK.
  - Registry lakes: **6/6** located and surviving the filters.
  - GLO lakes > 0.028 km²: 46/46 **located** and surviving the static filters. **Correction (29 Sep):**
    that check measures the locating step only. **End to end, the scan re-finds 24 of the 46** GLO
    lakes by its own matching rule (any located outline within 200 m): 6 as registry lakes and 18
    as candidates. One of the 18 (GLO_86.81678_27.94078) is matched only through B23, a
    negative-threshold body whose area is land-inflated, so **23/46 are credible**. Verified offline
    (the stored rows reproduce the scan's 62 candidates exactly; outlines from a locate-only rerun
    that reproduced the same 553 bodies). The 22 clear losses:
    - **11 removed as "in registry" without being registry lakes.** Discovery drops any body that
      touches a registry lake's *monitored region* (outline + ≥ 1 km, built for measuring that
      lake), so separate lakes 0.3–2 km from Imja, Hongu 1, Hongu 2, GL086917E27832N and
      GL086928E27850N are dropped. The largest is GLO_86.938_27.85715 (0.217 km²).
    - **11 followed but (almost) never counted as water.** 10 because most clear dates fail the 0.8
      separability floor (lake zones 8–100× the lake; e.g. GLO_86.86939_27.77145, 0.555 km²:
      5 water dates, 188 not separable). 1 (GLO_86.95857_27.83629, 5,503 m) is frozen on 323 dates.
    - Earlier counts in this file and in chat (12 / 11, then 10 / 13) came from matching by one
      footprint instead of all located outlines; the figures above replace them.
    - Phase 4.6b addresses both before any threshold floor is chosen.
  - Removed by filter: in registry 55, river 17, too small 334, not persistent 85.
  - **62 flagged for review** (dry run: nothing sent): 33 "Not in GLO or Sachet's registry",
    29 "Known lake (in GLO)". 2 are EMERGING, both GLO lakes: B36 and B193.
  - Full report (tables, yearly areas, all evidence granules): `runs/discovery/full-imja-report.md`
    (not in git; the scan record in Atlas holds the same data).

**Finding: many candidates carry a likely-false-positive signature (negative Otsu thresholds).**
- On each date, water = MNDWI above that date's lake-zone Otsu threshold. For **20 of the 33
  unmapped** candidates, and **9 of the 29 GLO-matched** ones, the median threshold on their
  water dates is **below 0** (−0.56 to −0.08).
  - Otsu there split two kinds of land (e.g. dry rock vs damp debris or shadowed ground), not
    water from land.
  - Their "water" area stays near a constant share of the footprint for years.
  - The GLO-matched lakes with this signature have land-inflated areas.
- Known lakes sit well above 0: the GLO-matched candidates' median threshold is +0.135.
- The **13 unmapped candidates with positive thresholds** (+0.06 to +0.43) are the actual review
  list, but a positive threshold is not proof: **B519 lies at 7,922 m** (DEM), where no lake can be.
- Per-candidate thresholds and footprint fill: `runs/discovery/full-imja-signatures.json`.
- The measurement method for registry lakes is not affected in the same way: its lake zones are
  centred on mapped water.
- **Proposed next step (maintainer decision; not implemented):** a physical floor for discovery
  water, e.g. require the Otsu threshold ≥ 0 (or the upper class's mean MNDWI > 0).
  - Validate it first against the 6 registry lakes and 46 GLO lakes in this tile, and report any
    it loses.
  - Then reclassify. The histograms are on disk; only counts at changed thresholds need Earth
    Engine.
  - Do not send candidates to review before that.

**Storage after the scan:**
- Atlas **215.9 MB of 512 MB (42.2 %)**:
  - `discovery_dates` 51.0 MB (672 records: 634 format 3, incl. the superseded record of the
    date whose inputs changed, + 38 format 2 from 28 Sep).
  - `discovery_bodies` 4.3 MB.
  - Legacy `discovery_body_sets` 8.4 MB (2 documents, could be removed once no longer needed as
    provenance).
- Histogram files: 31 MB, 673 files.
- Free disk 5.1 GiB.

## Phase 4.6b: discovery recall, core-zone pilot (not adopted)
Context: end to end the 29 Sep scan re-finds 24/46 GLO lakes (23 credible). 11 of the losses
come from the registry filter's monitored region, 11 from classification: 10 fail the 0.8
separability floor because their lake zones are 8–100× the lake, and 1 is frozen.

**Pilot** (29 Sep, dry run, discovery only; the measurement method was not touched). Code is on
branch **`pilot/zone-core`** (commit 8450164), not on main.
- **Rule:** the Otsu zone is seeded from a "typical water" core instead of the largest located
  outline. The core is the area covered by the body's located outlines in at least half of the
  half-year periods in which it was located (vectors only). Zone = (core + 30 m) + max(150 m,
  1 × equivalent radius). The footprint for water counts is unchanged.
- **Scope:** 56 bodies (the separability losses, 15 passing GLO lakes, 20 unmapped candidates,
  6 registry-outline-fix bodies) plus the current zones of the 6 registry-fix bodies:
  60 zone-bodies × 633 dates = 37,980 pairs.
  - 265 Earth Engine requests, ~3.6 h. The 24 gap dates were retried at 2 dates per request
    (`--pairs-per-request 120`).
  - The cores were reproducible (identical keys on the retry).
  - Rows are in `discovery_dates`. 60 `discovery_bodies` documents carry pilot-only fields
    (`zoneSource`, `core`, `coreAreaM2`, `coreMaxCoverage`, `derivedFrom`) that main's schema
    does not declare; that is harmless (main never rewrites them).
  - Report: `runs/discovery/pilot-zone-report.json`.
- **Result:**
  - It recovers 3 of the 11 GLO lakes lost to separability, each with its own body:
    GLO_86.86939 (0.555 km², B11), GLO_86.80435 (0.308, B18) and GLO_86.88821 (0.072, B39).
  - 1 passing lake drops (B104: 3 → 2 years with water).
  - Of 20 current unmapped candidates, only 3 are removed (B94, B38, B98). The 13
    positive-threshold ones, including B519 at 7,922 m, are unchanged, and so are 4
    negative-threshold ones (B240, B223, B121, B472).
- **Why not adopted:** a small gain for a full recompute. The core fixes grossly oversized zones,
  but the zone is still footprint + max(150 m, 1 × equivalent radius), about 4× the footprint,
  so small lakes stay at roughly 10–15 % of their zone and separability at 0.5–0.7.
- **Corrected expectation for the registry-outline fix: 2–3 GLO lakes, not 11.**
  - The pilot followed 6 of its 48 bodies. Only B33 (GLO_86.938, 0.217 km²; water in 10 years)
    and B62 (GLO_86.91506, 0.056; 11 years) are clearly recovered; B44 (GLO_86.91386, 0.113) is
    marginal with 3 years.
  - B46, B71 and B6 have water on 0–1 dates or years under either zone. B6 is a 10 km² merged
    body next to Imja covering 3 small lakes.
  - Registering a body is necessary but not sufficient: separability still limits most of these
    lakes.

## Phase 4.6b: discovery-scan 0.4.0 (adopted discovery settings)
Adopted by the maintainer after two pilots (30 Sep). **Discovery only**: the measurement method
(s2-mndwi-otsu@1.2.0) for registry lakes is unchanged. All values are in `config/discovery.json`,
provisional, each with its basis.
- **Zone:** the Otsu zone is the footprint (largest located outline + 30 m) plus a **fixed 75 m ring**
  (`zoneBufferM`). It replaces footprint + max(150 m, 1 × equivalent radius), which made every
  zone about 4× its footprint.
  - Second pilot (branch `pilot/zone-buffer`, 4588a5f; 30 bodies, June–October, 56 Earth Engine
    requests): lost-to-separability bodies went from 12 to 221 separable dates.
  - It recovered 4 of the 11 lost GLO lakes on their own bodies: GLO_86.86939 (0.555 km²),
    GLO_86.80435 (0.308), GLO_86.88821 (0.072) and GLO_86.77455 (0.038).
  - No passing lake was lost, and 2 of 4 negative-threshold candidates dropped out.
  - The core-zone pilot (`pilot/zone-core`) was not adopted.
  - Lowering only the 150 m minimum would have changed 5 of 30 bodies: the radius term dominated.
- **Separability floor:** stays 0.8. The relaxed "water-like upper class" rule is not adopted; it
  can be re-tested offline on the new zones' histograms.
- **Threshold floor:** `minWaterThreshold` = 0. A date whose Otsu threshold is below 0 is not a
  water date; it counts like a not-separable date, and its threshold and counts stay stored. The
  scan record counts these as `bodyDatesBelowThresholdFloor`.
- **Elevation ceiling:** `maxElevationM` = 5,850 m (highest GLO lake in the tile, 5,534 m, +
  ~300 m). Bodies above it are not followed (`removedBy: 'above_ceiling'`). From one tile; check
  regional elevations before tiling.
- **Registry filter:** a body is dropped as a registry lake only if one of its located outlines
  touches a registry lake's **outline** (`findRegistryLakesTouchingOutline`), no longer its
  monitored region. Expected: +2–3 GLO lakes (see above), and up to 48 more bodies followed.
- **One date per Earth Engine request** (`maxDatesPerRequest: 1`): multi-date requests timed out
  in the pilots.
- **Expected effect:** about 28–30 of 46 GLO lakes credibly re-found (from 23), and about 12
  unmapped candidates before any additions from the new zones and registry bodies. Estimates from
  pilots and offline tests; the run will measure it.
- **Combined run cost:** every body gets a new zone, so nothing stored is reused. About 530
  bodies × 633 dates ≈ 335,000 pairs: about 1,300 Earth Engine requests and 7–10 h, plus
  retries, about +40 MB in Atlas and about +31 MB of histogram files.
- **Run:** `npm run scan-tile -- --lake GL086925E27898N --dry-run --end 2026-09-29 --out
  ../../runs/discovery/scan-v040.json`, detached with `nohup caffeinate`, log
  `runs/discovery/scan-v040.log`.

## Phase 4.6b: 0.4.0 Imja dry-run result (30 Sep)
**Run:** 00:13–06:06 UTC (5 h 53 min).
- 1,320 Earth Engine requests (15 failed and succeeded on retry), **0 gaps**.
- 553 bodies located, identical to 29 Sep. 514 followed; 633 dates × 514 = 325,362 pairs, of
  which 7,482 histograms were read from the pilot's files.
- Log: `runs/discovery/scan-v040.log`, output `scan-v040.json`, analysis `report-v040.json`.
  Nothing sent to review.

**Recall: 34 of 46 GLO lakes > 0.028 km²** by the scan's own matching rule (was 24; 23 credible).
- 6 are registry lakes; 27 are candidates' own bodies. 1 (GLO_86.87462_27.75871) counts only
  through a neighbouring candidate (B11, 125 m), so **33 are found through their own body**.
- **Newly found (13):**
  - 7 through the registry-outline fix: GLO_86.938_27.85715 (0.217 km², B33),
    GLO_86.96631_27.79891 (0.213, B28), GLO_86.91386_27.89399 (0.113, B44), GLO_86.92714_27.82431
    (0.090, B46), GLO_86.91866_27.85672 (0.083, B32), GLO_86.91506_27.82769 (0.056, B62) and
    GLO_86.9271_27.8595 (0.038, B96). The pilot predicted 2–3; the 75 m zone helps these too.
  - 6 through the 75 m zone: GLO_86.86939_27.77145 (0.555, B11), GLO_86.80435_27.97524 (0.308,
    B18), GLO_86.82007_27.97943 (0.030, B18), GLO_86.88821_27.7573 (0.072, B39),
    GLO_86.77455_27.96214 (0.038, B118), and GLO_86.87462_27.75871 (0.050, by proximity to B11).
- **Lost since 29 Sep (3), as intended:** GLO_86.81678_27.94078 and GLO_86.82226_27.95 (both
  through B23) and GLO_86.84394_27.88666 (B79). Those matches were land-inflated; under the
  75 m zone and threshold floor, B23 and B79 have no water dates (B79 had 66 dates below the
  floor).
- **Still lost (12):**
  - Separability: GLO_86.94233_27.79598 (B45: 2 water dates in 2 years), GLO_86.86355_27.75997
    (B53: 3 dates in 2 years), GLO_86.89786_27.88618 (B50: none), GLO_86.93415_27.82376 (B71:
    none), GLO_86.86723_27.91465 (B95: none).
  - Next to Imja: GLO_86.90105_27.91115, GLO_86.89353_27.90669 and GLO_86.90625_27.90963 are
    all in B6, a 10 km² merged body with 0 water dates (291 not separable).
  - Frozen: GLO_86.95857_27.83629 (B22/B65: 415/408 frozen dates).
  - Land-inflated before: the 3 above.
- **Elevation ceiling:** 15 bodies at 5,904–7,922 m, none within 200 m of any GLO lake (any size)
  or registry outline. On 29 Sep: B519 was a candidate, 1 not persistent, 13 too small.
- **Filter counts vs 29 Sep:** followed 481 → 514 = 481 + 48 released by the outline rule − 15
  above the ceiling (all 15 had been followed). Transitions:
  - too small (334) → 293 too small, 24 not persistent, 4 candidates, 13 ceiling
  - not persistent (85) → 43 too small, 33 not persistent, 8 candidates, 1 ceiling
  - candidates (62) → 27 candidates, 22 too small, 12 not persistent, 1 ceiling. The 34 lost are
    mostly the negative-threshold ones: the floor removes their water dates.
  - the 48 released → 34 too small, 5 not persistent, 9 candidates.
  - Totals: too small 392, not persistent 74, candidates 48.
- **Candidates:** 48 (9 unmapped, 39 GLO-matched).
  - Unmapped: 7 of the 13 positive-threshold candidates from 29 Sep (B115, B120, B195, B206, B232,
    B401, B416), plus 2 that were not persistent then (B188, B222). B519 is above the ceiling;
    B308, B142, B412, B60 and B282 dropped out.
  - B115 and B401 lie 19 m apart (possibly one water body).
- **EMERGING (2), both weak:**
  - B36 (GLO_86.97449_27.80553): run 0.135 → 0.181 km², but 22 of its 25 points are lower
    bounds, including the first. Exact points: 0.157–0.181 km², within the uncertainty.
  - B108 (GLO_86.79328_27.89079): all 14 water dates are December–April.
- **Winter "water":** clear lake ice with low NIR is not caught by the snow/ice test (NIR ≥ 0.25
  and NDSI ≥ 0.4), so it can count as water. December–April dates make up all of B108's water
  dates and half of B195's, B188's and B222's. Areas on those dates show ice-covered extent, not
  open water.
- **Proposed next steps** (30 Sep: the EMERGING rule and the removal are done; see below):
  - EMERGING should use exact (not lower-bound), open-water-season (May–November) observations
    only.
  - Review the 9 unmapped candidates by eye.
  - Decide whether to remove the superseded 0.3.0 `discovery_dates` records (~57 MB) after a
    backup.
- **Storage:** Atlas 282.1 MB of 512 MB (55.1 %; `discovery_dates` 110 MB incl. the 0.3.0 records,
  `discovery_bodies` 10.8 MB). Histogram files 62 MB. Free disk 5.5 GiB.

## Decision (30 Sep, maintainer): discovery water decisions use exact May–November observations only
Decided **before the Purepu backtest**, so the backtest cannot influence it.
- **Rule:** discovery water decisions for EMERGING and for persistence (years with water) use
  only **exact May–November** observations, like the registry measurement method
  (`config/timeseries.json` `seasonMonths`). Winter dates stay in the evidence as a separate,
  clearly labelled **"ice-covered extent"** series.
- **Reason:** the 0.4.0 report found that winter areas are ice-covered extent, not open water.
  Clear lake ice that is dark in NIR fails the snow/ice test and counts as water.
  - B108's EMERGING label rests entirely on December–April dates.
  - B36's rests on lower-bound (partial) points.
  - Several unmapped candidates have a third to three-quarters of their water dates in winter.
- **Status:** approved by the maintainer on 30 Sep as proposed below, implemented, and applied
  offline to the 0.4.0 Imja scan (see "Phase 4.6b: discovery-scan 0.5.0").

### discovery-scan 0.5.0 (classification only; approved 30 Sep, implemented)
- **Decision observation:** a date whose UTC month is May–November, whose state is water or no
  water (clear, not frozen or partly frozen, not obscured, separable, threshold ≥ 0), and which
  is **exact** (≤ 10 % of the footprint obscured; otherwise a lower bound).
- **Persistence (STABLE_NEW):** water in ≥ 3 different years, counting exact May–November water
  observations only.
- **EMERGING:**
  - The run uses exact May–November decision observations only.
  - A lower-bound or out-of-season date neither extends nor breaks the run.
  - Needs ≥ 3 consecutive exact water observations, the last area above the first by more than
    their combined σ, and perennial ice nearby (unchanged).
- **Size and "open water observed":** only May–November water observations count. A lower bound
  is allowed, since it can only understate the area. A body with water only in December–April is
  removed as `only_frozen`.
- **Evidence:** STABLE_NEW uses the last exact May–November water date of each year; EMERGING
  uses its run. Winter (December–April) water-state dates form a separate `iceCoveredExtent`
  series (date, area, σ, lower-bound flag), labelled "ice-covered extent (winter; not open water;
  not used in any decision)".
- **Config:** `decisionSeasonMonths` [5–11] and `exactMaxObscuredShare` 0.1, each with its basis.
- **Version:** the classification becomes 0.5.0. Stored rows do not depend on classification,
  so a new `rowsVersion` ("discovery-scan@0.4.0") keeps the row keys, and a later 0.5.0 run
  reuses all 325,362 stored 0.4.0 rows.

### Backup before cleanup (30 Sep)
`backups/pre-cleanup-2026-09-30/`, each verified document by document:
- `discovery_dates.ejson.gz`: 1,305 documents, 26.9 MB, sha256 `f90ee6df…`
- `discovery_bodies.ejson.gz`: 1,056 documents, 2.1 MB, sha256 `4853ae75…`
- `discovery_body_sets.ejson.gz`: 2 documents, 1.6 MB, sha256 `3294a8b5…`

The removal was approved on 30 Sep, keeping the 2 legacy `discovery_body_sets` documents. It was
done in this order (one-off scripts; the counts were asserted before anything was deleted):
1. **Histogram references copied:** 258 files that the 0.4.0 rows reused from the buffer pilot were
   recorded only in 0.3.0 records. Their references (path, SHA-256, bytes, body keys) were copied
   into the matching 0.4.0 records (same tile, date and `histKey`), after the SHA-256 of each file
   on disk was verified.
2. **Baseline:** the 0.4.0 scan was reclassified offline under its own rules
   (`runs/discovery/reclass-v040-baseline.json`). It reproduces the scan record exactly: 48
   candidates with the same types, inventory status, summaries, evidence dates and sizes, and
   recall 34/46 with the same 34 lakes.
3. **Deleted:** 634 0.3.0 records and 38 format-2 records from `discovery_dates` (672), 542
   `discovery_bodies` no 0.4.0 row uses (481 from the 29 Sep body set, 61 pilot-only zones), and
   1,305 histogram files (34.9 MB) referenced only by the deleted records.
   - Kept: the 633 0.4.0 records, their 514 bodies, the 2 body sets, and all `discovery_scans`.
   - Verified afterwards: all 891 file references in the remaining records exist, with matching
     SHA-256. Every body key in the rows has its body.
   - One older file, `T86.75E27.75N/2023-11-18_cfd80922cd25.json.gz` (72 KB, written 29 Sep 05:49
     UTC, format-1 naming), was not referenced by any record before or after. It was not on the
     approved list and is left in place.
4. **Check:** reclassifying under 0.4.0 rules again gives a byte-identical result (SHA-256
   `ca665b4b…`).

Atlas: 282.1 MB → **218.8 MB** of 512 MB (42.7 %). Histogram files: 62 MB → 25 MB.

## Phase 4.6b: discovery-scan 0.5.0 (30 Sep): offline reclassification of the 0.4.0 Imja dry run
**Classification only**, as approved (see the decision above). Stored rows, zones, footprints, the
locating rule and the measurement method (s2-mndwi-otsu@1.2.0) are unchanged. No Earth Engine
requests; still a dry run, nothing sent to review.
- **Config** (`config/discovery.json`, each with its basis):
  - `decisionSeasonMonths` [5–11];
  - `exactMaxObscuredShare` 0.1;
  - `rowsVersion` "discovery-scan@0.4.0", which keys the stored rows (`discovery_dates.dateKey`), so
    a 0.5.0 scan of the Imja tile reuses the 325,362 stored rows.
- **Code:**
  - `classifyBody(facts, rows, params, rules?)` in `src/analysis/discovery.ts`. Without `rules` it is
    exactly 0.4.0.
  - `maxWaterAreaM2(rows, rules)` gives the size (May–November water, lower bounds included).
  - The scan passes `DISCOVERY_RULES`. The per-candidate `areaSeries` holds May–November only.
  - A separate `iceCoveredExtent` series (date, area, σ, lower-bound flag) is labelled "ice-covered
    extent (winter; not open water; not used in any decision)". It appears in the scan output and
    in the candidate's `discovery` record.
  - Summary gains `seasonWaterScenes`, `exactSeasonWaterScenes` and `iceCoveredScenes`;
    `waterScenes` counts exact May–November water.
- **One implementation detail:** a body whose only water dates are in December–April has a
  May–November size of 0. As approved, it is removed as `only_frozen`, not `too_small`; a body with
  no water at all is still `too_small`. A unit test covers both.
- **Tool:** `npm run reclassify-discovery -- --scan <id> --rules scan|current --locate
  ../../runs/discovery/locate-pilot.json --out <file> [--with-removed]`
  (`src/services/discoveryReclassify.ts`). It works from the scan record (static facts), the
  stored rows and the located outlines (GLO recall). It is read-only.
- **Tests:** 25 suites, 259 tests (13 new in `test/discovery-v050.test.ts`: month boundaries, winter
  only → only_frozen, winter years and lower bounds not counting for persistence, the run neither
  extended nor broken by lower-bound or winter dates, evidence dates, size).

**Result on the 0.4.0 Imja scan** (`runs/discovery/reclass-v050.json`; 0.4.0 baseline
`reclass-v040-baseline.json`):

| | 0.4.0 | 0.5.0 |
|---|---|---|
| Followed | 514 | 514 |
| Removed before classification (registry, ceiling, river) | 7 + 15 + 17 | same |
| Too small | 392 | 392 |
| Not persistent | 74 | 66 |
| Only frozen (water only in December–April) | 0 | 16 |
| Flagged for review | 48 (46 STABLE_NEW, 2 EMERGING) | **40 (all STABLE_NEW)** |
| Unmapped (not in GLO or registry) | 9 | **5** |
| GLO lakes > 0.028 km² re-found | 34 / 46 | **33 / 46** |

- **24 bodies changed; 490 unchanged.**
  - EMERGING → STABLE_NEW (1): B36.
  - EMERGING → only frozen (1): B108.
  - STABLE_NEW → not persistent (7): B120, B188, B222 and B232 (unmapped), and B158, B164 and B199.
    The last three match GLO lakes of 0.017–0.022 km², below the 0.028 km² recall set.
  - Not persistent → only frozen (15): B53, B58, B150, B166, B177, B187, B274, B295, B330, B369,
    B377, B443, B472, B482, B526.
- **Recall lost (1): GLO_86.79328_27.89079** (0.037 km², GLO years 2017–2024), through B108.
  - B108's 14 water dates are all December–April.
  - Its 619 other dates: 334 obscured, 105 frozen, 75 partly frozen, 105 not separable, and no
    water/no-water decision at all.
  - So Sachet has no open-water observation of this lake; it is missed, not re-found. No
    May–November date is clear, unfrozen and separable there.
  - No lake was gained.
- **EMERGING: none.**
  - B36 (GLO_86.97449_27.80553, 0.166 km²): 19 of its 24 May–November water dates are lower
    bounds. The exact run is 5 observations, 2021-08-10 → 2026-08-19, 0.167 → 0.181 km²: growth
    0.014 km², below the combined σ of 0.031 km². It is now STABLE_NEW (exact water in 2021, 2024
    and 2026).
  - B108: see above.
- **Unmapped candidates (5)**, all STABLE_NEW (exact May–November water; years; ice-covered dates):
  - B115: 5,330 m, 8 dates; 2019, 2020, 2022–2024; 1 ice-covered date.
  - B195: 5,211 m, 8 dates; 2019, 2021, 2023–2025; 9 ice-covered dates.
  - B206: 5,424 m, 6 dates; 2023–2025.
  - B401: 5,299 m, 3 dates; 2017, 2020, 2022. It lies next to B115 (see above: possibly one water
    body).
  - B416: 5,455 m, 4 dates; 2019, 2023, 2025.
  - Dropped from the unmapped list: B120 (exact water in 1 year), B188 (2), B222 (1), B232 (2).
- **Storage:** Atlas 218.8 MB of 512 MB. The reclassification writes only local files.
- **Next (not done):** review the 5 unmapped candidates by eye; the Purepu backtest under 0.5.0
  (the season rule was decided before it); decide whether B108-type lakes need a separate check.
