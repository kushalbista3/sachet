# Sachet (सचेत) — handover

State as of **2 Oct 2026** (newest section: the last one). Read `CLAUDE.md` first: it holds the project rules (no forecasts,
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
docs/           this file, roadmap.md, pitch-numbers.md, experiments/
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
| Phase 6 / 6b | Purepu backtest (dry run, frozen discovery-scan@0.5.0 at `aa4d1a4`, tile T85.50E28.25N): the July 2025 Purepu supraglacial lake is flagged for review as STABLE_NEW from 2022-05-02 (body B75, Phase 6b look-ahead check, imagery to 2023-06-01; body B15, the full-imagery Phase 6 scan, flags from 2022-05-05), never EMERGING. See "Phase 6" and "Phase 6b" |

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
- May–November only (`config/timeseries.json` `seasonMonths`); other dates are stored as gaps with status `not_attempted` / reason `not_attempted_outside_season`. Exception: 261 December–April records (257 at Imja Tsho) were attempted on 24 Sep 2026 before the season rule; 90 carry an area. They stay stored; no growth flag uses them (the sustained-growth rule covers May–November only; the jump, loss and new-water checks do not filter by month).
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

Contents today: **37,005** records under 1.2.0, 5,471 of them with a measured area and a polygon (one record marked invalid) + 2 under 1.0.0 (kept, excluded); **157.8 MB of the 512 MB free tier** (`dataSize + indexSize`; 75.8 MB compressed on disk). Every current-method record is reconstructable (`GET /api/measurements/:id` resolves params and polygons).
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
  On their review dates, the 5 unmapped candidates are spectrally snow/ice-like, not open water (see "Diagnostic (30 Sep): spectra of the 0.5.0 unmapped candidates"; no rule changed).
  Purepu backtest (Phase 6 / 6b): the July 2025 GLOF lake is flagged for review as STABLE_NEW from 2022-05-02 (body B75, Phase 6b look-ahead check, imagery to 2023-06-01; body B15, the full-imagery Phase 6 scan, flags from 2022-05-05) but never as EMERGING, because the glacier-adjacency rule does not see debris-covered ice. See `docs/pitch-numbers.md` for the judge-facing evidence sheet with sourced pitch numbers.
- Earth Engine returned very slightly different lake-zone histograms for identical inputs on 65 of 17,898 (date, body) pairs (separability ±0.025, thresholds and counts identical); a zone near the 0.8 separability floor could flip between runs.
- The inventory's `country` field is shown as given ("China" for lakes on the Tibetan side).
- EOX Terrain Light basemap: attribution shown; licence terms not verified for public/commercial use.
- On the Mac, `apps/api/.env` held `PORT=3000`, but PostgreSQL there uses 3000, so the API was run with `PORT=3099` and the viewer with `API_PORT=3099`. Port 3000 has not been checked on the Windows laptop.

## Running it
Node 24 (the `node:sqlite` GLO script needs ≥ 22.5; Angular CLI 22 needs ≥ 22.22.3 or ≥ 24.15.0). From the repo root:
```
npm install
npm run build -w @sachet/shared
cp apps/api/.env.example apps/api/.env      # then fill in (see below)
cd apps/api && PORT=3099 npm run dev        # API
cd apps/web && API_PORT=3099 npx ng serve --port 4200   # viewer
cd apps/api && npm test                     # 25 suites, in-memory MongoDB: MONGOMS_SYSTEM_BINARY if set, else the Homebrew mongod, else the downloaded binary
```
`.env` needs `PORT`, `MONGODB_URI` (Atlas SRV string), `EE_PROJECT_ID` (`sachet-509601`) and
`EE_SERVICE_ACCOUNT_KEY_PATH` (**absolute path** to the service-account JSON key; update it on a
new machine). The key file must never be committed (`.gitignore` covers it).

Useful commands (in `apps/api`): `timeseries`, `timeseries-all`, `growth`, `growth-all`,
`compare-glo`, `scan-tile`, `repeat-locate`, `mark-invalid`, `migrate-storage`, `export-backup`, `load:inventory`,
`storage-stats`, `migrate-discovery-dates`, `reclassify-discovery`, `review-pack`.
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

## Diagnostic (30 Sep): spectra of the 0.5.0 unmapped candidates vs GLO lakes (no rule changed)
### 1. Purpose and scope
- The question: are the five 0.5.0 unmapped Imja candidates (B195, B416, B206, B115, B401) open water?
  And is there a physically justified spectral property that separates them from confirmed open-water
  GLO lakes?
- **Diagnostic only.** It changed no discovery configuration, threshold, filter, zone construction,
  measurement method, classification logic or 0.5.0 code.
- Nothing was written to Atlas, and no discovery scan was run (the only scan involved is the
  existing 0.4.0 dry run, `6abc542de245e126a9869e00`). Discovery rules are not frozen for the Purepu
  backtest, and nothing here is a production rule.

### 2. Data used
- **Review pack** (`runs/discovery/review-pack/`, git-ignored):
  - 16 chips, 1 km across, natural colour (B4/B3/B2) and false colour (B12/B8/B4), made with
    `npm run review-pack` (committed 1 Oct; see "Review pack tool").
  - Dates: B195 2019-05-08 and 2025-09-05; B416 2019-10-05 and 2025-09-28; B206 2023-07-16 and
    2025-06-25; B115 and B401 2020-10-09 and 2022-08-25.
  - Each is the earliest and the latest exact May–November water date with none of the footprint
    obscured.
- **Candidate outlines:** the review pack's outlines were reused exactly (not redrawn). Each is the
  scan's evidence-outline method: water pixels in the footprint at that date's stored lake-zone Otsu
  threshold. Pixel counts inside them in this extraction equal the review pack's counts for 10 of 10.
- **GLO references:**
  - Selection: GLO lakes > 0.028 km² that the 0.5.0 result re-finds through their own single-lake
    body; the 10 smallest. They are closest in size to the candidates, so edge-pixel mixing is
    comparable. Excluded: B18 (it covers two GLO lakes) and GLO_86.87462_27.75871 (found only by
    proximity).
  - The 10: B107 GLO_86.93728_27.81737, B111 GLO_86.83815_27.9287, B105 GLO_86.77795_27.95158,
    B109 GLO_86.87584_27.83782, B104 GLO_86.78197_27.9505, B118 GLO_86.77455_27.96214,
    B96 GLO_86.9271_27.8595, B88 GLO_86.95986_27.82058, B62 GLO_86.91506_27.82769,
    B74 GLO_86.84434_27.81076 (0.030–0.060 km²).
  - Also B123 = GLO_86.9105_27.82084 (0.022 km²), the lake next to B206, for the spatial check.
  - Outlines: the same procedure (the scan's `evidenceOutlines`), same granules, stored thresholds.
- **Dates for the references:** the earliest and the latest review-pack date on which the lake is exact
  May–November water. Where fewer than two qualified, the exact water date nearest to a review date
  was used (marked † in the table):
  - B111: no usable review date; 2025-09-23 (5 days from 2025-09-28) and 2023-10-09 (85 days
    from 2023-07-16).
  - B104: 2023-06-01 (45 days from 2023-07-16).
  - B118: 2019-05-18 (10 days from 2019-05-08).
  - B96: 2019-10-10 (5 days from 2019-10-05).
  - B123: 2025-07-07. On B206's date 2025-06-25, B123 was not separable.
- **Procedure:**
  - Unweighted mean over the 10 m pixels whose centre lies inside the outline, in the tile's UTM
    zone (EPSG:32645).
  - Imagery: a mosaic of exactly the scan's granules for that date (`COPERNICUS/S2_SR_HARMONIZED`,
    DN / 10,000 = surface reflectance). B11 and B12 are 20 m bands sampled on the 10 m grid.
  - MNDWI = (B3 − B11)/(B3 + B11) and NDWI = (B3 − B8)/(B3 + B8) are per-pixel means.
  - The harmonized collection has no negative values, so 0.000 means at or below zero. NDWI is 1.000
    where B8 is 0.
- **Outputs** (git-ignored): `runs/discovery/spectral-diagnostic/spectral.json` (every value,
  granule and product ID, outline, percentiles, sun angles) and `b206-geometry.json`; the scripts are
  in `runs/discovery/spectral-diagnostic/scripts/`.

### 3. Earth Engine requests
- Review pack (earlier today): **17** (1 outline request + 16 chips).
- This diagnostic: **3** (1 outline request for the 22 reference (body, date) pairs + 2 band-mean
  requests), no retries. It was estimated at 3 before running.
- Total: **20**. The B206 geometry check, the offline tests and the counts below used no Earth Engine.

### 4. Spectral table (every observation; reflectance, 0–1)
| ID | Type | Date | B2 | B3 | B4 | B8 | B11 | B12 | MNDWI | NDWI | Pixels |
| -- | ---- | ---- | -: | -: | -: | -: | --: | --: | ----: | ---: | -----: |
| B195 | Unmapped candidate | 2019-05-08 | 0.123 | 0.157 | 0.171 | 0.155 | 0.057 | 0.063 | 0.476 | -0.004 | 237 |
| B195 | Unmapped candidate | 2025-09-05 | 0.200 | 0.198 | 0.183 | 0.130 | 0.006 | 0.007 | 0.921 | 0.201 | 309 |
| B416 | Unmapped candidate | 2019-10-05 | 0.195 | 0.173 | 0.154 | 0.121 | 0.009 | 0.012 | 0.901 | 0.180 | 248 |
| B416 | Unmapped candidate | 2025-09-28 | 0.285 | 0.262 | 0.246 | 0.209 | 0.017 | 0.018 | 0.869 | 0.111 | 241 |
| B206 | Unmapped candidate | 2023-07-16 | 0.213 | 0.226 | 0.230 | 0.200 | 0.078 | 0.070 | 0.492 | 0.058 | 213 |
| B206 | Unmapped candidate | 2025-06-25 | 0.217 | 0.226 | 0.232 | 0.197 | 0.069 | 0.059 | 0.541 | 0.067 | 162 |
| B115 | Unmapped candidate | 2020-10-09 | 0.160 | 0.178 | 0.180 | 0.154 | 0.035 | 0.033 | 0.649 | 0.062 | 306 |
| B115 | Unmapped candidate | 2022-08-25 | 0.158 | 0.173 | 0.174 | 0.148 | 0.047 | 0.040 | 0.562 | 0.069 | 237 |
| B401 | Unmapped candidate | 2020-10-09 | 0.157 | 0.174 | 0.173 | 0.144 | 0.038 | 0.036 | 0.638 | 0.090 | 128 |
| B401 | Unmapped candidate | 2022-08-25 | 0.136 | 0.151 | 0.150 | 0.127 | 0.055 | 0.050 | 0.477 | 0.087 | 114 |
| B107 | GLO lake 0.030 km² | 2025-09-05 | 0.225 | 0.260 | 0.256 | 0.189 | 0.099 | 0.078 | 0.468 | 0.154 | 447 |
| B107 | GLO lake 0.030 km² | 2025-09-28 | 0.244 | 0.277 | 0.261 | 0.149 | 0.088 | 0.079 | 0.548 | 0.299 | 374 |
| B111 | GLO lake 0.031 km² | 2025-09-23 † | 0.111 | 0.094 | 0.029 | 0.006 | 0.033 | 0.029 | 0.495 | 0.912 | 253 |
| B111 | GLO lake 0.031 km² | 2023-10-09 † | 0.051 | 0.042 | 0.000 | 0.000 | 0.012 | 0.014 | 0.593 | 1.000 | 244 |
| B105 | GLO lake 0.036 km² | 2019-05-08 | 0.270 | 0.249 | 0.184 | 0.106 | 0.033 | 0.035 | 0.735 | 0.426 | 322 |
| B105 | GLO lake 0.036 km² | 2023-07-16 | 0.110 | 0.123 | 0.055 | 0.019 | 0.032 | 0.028 | 0.614 | 0.769 | 344 |
| B109 | GLO lake 0.036 km² | 2020-10-09 | 0.352 | 0.383 | 0.279 | 0.075 | 0.042 | 0.037 | 0.814 | 0.677 | 348 |
| B109 | GLO lake 0.036 km² | 2023-07-16 | 0.325 | 0.355 | 0.246 | 0.057 | 0.035 | 0.029 | 0.831 | 0.730 | 338 |
| B104 | GLO lake 0.037 km² | 2023-07-16 | 0.105 | 0.122 | 0.060 | 0.015 | 0.027 | 0.024 | 0.654 | 0.792 | 323 |
| B104 | GLO lake 0.037 km² | 2023-06-01 † | 0.097 | 0.116 | 0.060 | 0.023 | 0.034 | 0.033 | 0.586 | 0.732 | 310 |
| B118 | GLO lake 0.038 km² | 2023-07-16 | 0.108 | 0.121 | 0.036 | 0.017 | 0.039 | 0.034 | 0.554 | 0.820 | 265 |
| B118 | GLO lake 0.038 km² | 2019-05-18 † | 0.234 | 0.234 | 0.180 | 0.117 | 0.056 | 0.052 | 0.609 | 0.341 | 257 |
| B96 | GLO lake 0.038 km² | 2025-09-05 | 0.109 | 0.112 | 0.042 | 0.014 | 0.029 | 0.027 | 0.597 | 0.810 | 326 |
| B96 | GLO lake 0.038 km² | 2019-10-10 † | 0.079 | 0.082 | 0.031 | 0.009 | 0.024 | 0.026 | 0.568 | 0.876 | 258 |
| B88 | GLO lake 0.047 km² | 2020-10-09 | 0.161 | 0.204 | 0.148 | 0.036 | 0.039 | 0.037 | 0.693 | 0.708 | 381 |
| B88 | GLO lake 0.047 km² | 2025-06-25 | 0.268 | 0.302 | 0.242 | 0.113 | 0.104 | 0.090 | 0.494 | 0.476 | 431 |
| B62 | GLO lake 0.056 km² | 2019-10-05 | 0.173 | 0.216 | 0.192 | 0.092 | 0.036 | 0.033 | 0.732 | 0.404 | 511 |
| B62 | GLO lake 0.056 km² | 2025-06-25 | 0.277 | 0.312 | 0.297 | 0.216 | 0.141 | 0.117 | 0.369 | 0.175 | 823 |
| B74 | GLO lake 0.060 km² | 2020-10-09 | 0.093 | 0.066 | 0.022 | 0.010 | 0.023 | 0.025 | 0.532 | 0.889 | 495 |
| B74 | GLO lake 0.060 km² | 2025-09-05 | 0.078 | 0.079 | 0.025 | 0.022 | 0.032 | 0.032 | 0.527 | 0.884 | 498 |
| B123 | GLO lake next to B206 (0.022 km², below the recall set) | 2023-07-16 | 0.163 | 0.202 | 0.152 | 0.070 | 0.071 | 0.061 | 0.489 | 0.494 | 232 |
| B123 | GLO lake next to B206 (0.022 km², below the recall set) | 2025-07-07 † | 0.179 | 0.219 | 0.154 | 0.060 | 0.070 | 0.060 | 0.540 | 0.594 | 239 |

† Not a review-pack date; see the date notes above. NDWI and Pixels (the pixel count of the mean) are
added columns.

### 5. Physical interpretation
- **Why these pass as water:**
  - The method's snow/ice test is NIR ≥ 0.25 AND NDSI ≥ 0.4, where NDSI = (B3 − B11)/(B3 + B11).
    That is the same formula as MNDWI.
  - A snow or ice surface whose NIR falls below 0.25 therefore stays "clear" with a high MNDWI and
    can pass the Otsu split as water. Its NIR can fall that low in shade, or when dirty or wet.
  - All 10 candidate observations have mean MNDWI 0.48–0.92 and NIR at the 90th percentile of
    ≤ 0.234.
  - So MNDWI cannot separate them from water: the candidate range is 0.476–0.921, the GLO range
    0.369–0.831.
- **Visible/NIR contrast is the expected discriminator:**
  - Liquid water absorbs NIR strongly, so an open-water pixel is much darker in B8 than in B3 even
    when turbid.
  - Snow and ice stay nearly as bright in NIR as in green.
  - Shading scales all bands roughly together, so a ratio (NDWI) is largely illumination-invariant,
    while an absolute NIR ceiling is not.
- **Candidates, by spectral class** (no candidate observation contains clean sunlit snow; the snow test
  removes it):
  - *Shaded snow/ice* (B416 both dates, B195 2025-09-05):
    - SWIR very low (B11 ≤ 0.018) and MNDWI 0.87–0.92, i.e. a snow-like NDSI.
    - Blue ≥ green ≥ red, as under diffuse skylight.
    - Red nearly equal to green (B4/B3 0.89–0.94) and NIR 0.66–0.80 of green.
    - Visible brightness only 0.15–0.29, far below sunlit snow.
  - *Dirty or wet snow, firn, or ice with debris* (B206 both, B115 both, B401 both, B195 2019-05-08):
    - Spectrally flat grey visible (B2 ≈ B3 ≈ B4, 0.12–0.23).
    - NIR 0.83–0.99 of green.
    - SWIR 0.035–0.078, above snow and below bare rock, as with debris or rock mixed in.
    - MNDWI 0.48–0.65.
  - *Open water:* none of the 10 observations. Per-pixel NDWI never reaches water-like values (90th
    percentile ≤ 0.243 in all 10; ≤ 0.135 in 8).
  - *Mixed pixels / lake–ice mixtures:*
    - Within-outline spread is narrow (NDWI 10th–90th percentile span ≤ 0.15), so no candidate
      outline is a mixture containing open-water pixels at 10 m.
    - Sub-pixel water, or a frozen or slush-covered pond, cannot be excluded from spectra.
    - In the review-pack chips, B115/B401 lie along the edge of a larger unmapped blue-green
      feature.
- **GLO references (22 observations):**
  - *Clear open water:* 13 observations with NDWI 0.68–1.00, NIR ≤ 0.075 and red below green
    (B4/B3 ≤ 0.73): B111, B105 2023, B109, B104, B118 2023, B96, B88 2020, B74.
  - *Turbid or partly mixed water:* 6 observations with NDWI 0.34–0.59: B105 2019-05-08, B118
    2019-05-18, B88 2025-06-25, B62 2019-10-05, and B123 on both dates.
  - *Mixtures of the lake with non-water margins:* 3 observations with NDWI < 0.30: B107 2025-09-05
    (0.154), B62 2025-06-25 (0.175), B107 2025-09-28 (0.299).
    - These three, and only these three, have a Sachet outline 25–49 % larger than GLO's largest
      mapped extent (all other references: ≤ 7 % larger). They also have raised SWIR (B11
      0.088–0.141).
    - Stored rows show this is not 2025 growth.
      - B62: in 2023–2026, 22 of its 26 exact June–August water dates have outlines of 61,400–89,100 m²,
        all at Otsu thresholds of 0.095–0.24, in every one of those years. All 18 September–November
        dates are 46,900–60,600 m², at thresholds of 0.22–0.40. GLO's largest yearly extent is
        55,630 m².
      - B107: on each of its 7 exact May–November water dates from 2023 on, the threshold is
        0.005–0.070 and the outline is 37,400–44,651 m², against GLO's 29,970 m².
    - So on some dates Sachet's MNDWI–Otsu outline of a real lake includes non-water surfaces too.

### 6. B206 spatial check (existing outline, not redrawn; offline)
- **Method:**
  - GLO polygons come from the maintainer-supplied `S2_20172024_NTB_GLOID_v1.02.gpkg` (ESRI:102025,
    Asia North Albers equal-area). Sachet outlines were projected forward into it (ellipsoidal
    Albers, Snyder 1987).
  - Checks: projected GLO areas equal the file's AREA exactly for all 8 years; the GLO centre lies
    inside every year's polygon; the projected B206 outline area is within 0.2 % of its geodesic area.
- **Result: spatially separate** (category 3 of 4):
  - The B206 outline is **345–414 m** (2023-07-16) and **356–427 m** (2025-06-25) from the GLO
    polygon of GLO_86.9105_27.82084, in every GLO year 2017–2024. It does not overlap any of them.
  - It is 341–352 m from Sachet's own B123 outlines of that lake (2023-07-16, 2025-07-07).
  - B206's footprint, the whole area in which it counts water, is 288 m from the lake.
  - The next GLO lakes are ≥ 929 m away.
  - None of this depends on how "adjacent" is defined: the gap is 17× one 20 m SWIR pixel.
- **What B206's statistics represent: snow/ice, not open water, not a mixture with that lake.**
  - On the same date as B123 (2023-07-16, sun zenith 18.9°), B206 has NDWI 0.058, NIR 0.200, red
    0.230 ≥ green 0.226.
  - B123, the mapped open water 341 m away, has NDWI 0.494, NIR 0.070, red 0.152 < green 0.202.
  - B206's pixel spread contains no water-like pixel (NDWI 90th percentile 0.110 and 0.106).
  - In the chips it is a grey patch in a snowfield, next to a larger unmapped teal feature to the
    east, which is also not near-black in false colour.

### 7. Proposed rule: none
No threshold separates the two groups with a margin, so no rule is proposed. The best physically
justified feature is the visible/NIR contrast (NDWI green–NIR), recorded as a **hypothesis**:

| Feature | Candidates (10 obs) | GLO (22 obs) | Overlap | Margin | Exceptions |
|---|---|---|---|---|---|
| NDWI (B3, B8), mean | −0.004 to 0.201 | 0.154 to 1.000 | 0.154–0.201 | none | GLO: B107 2025-09-05, B62 2025-06-25; candidates: B416 2019-10-05 (0.180), B195 2025-09-05 (0.201) |
| NDWI 90th percentile | 0.053 to 0.243 | 0.212 to 1.000 | 0.212–0.243 | none | GLO: B107 2025-09-05; candidate: B195 2025-09-05 |
| B8/B3 (of means) | 0.655 to 0.989 | 0.000 to 0.728 | 0.655–0.728 | none | GLO: B107 2025-09-05, B62 2025-06-25 |
| B4/B3 (of means) | 0.888 to 1.090 | 0.002 to 0.986 | 0.888–0.986 | none | GLO: B107 both dates, B62 2025-06-25 |
| B8 (NIR) mean, "NIR ceiling" | 0.121 to 0.209 | 0.000 to 0.216 | 0.121–0.209 | none | GLO: B107 both dates; B62 2025-06-25 (0.216) is above every candidate |
| Visible mean (B2+B3+B4)/3 | 0.146 to 0.264 | 0.031 to 0.338 | 0.146–0.264 | none | 8 GLO observations |
| MNDWI mean | 0.476 to 0.921 | 0.369 to 0.831 | 0.476–0.831 | none | 20 GLO observations |

Observations with mean NDWI below a cut T (shown only to expose the trade-off; not a tuned value):

| T | 0.10 | 0.15 | 0.20 | 0.25 | 0.30 | 0.35 |
|---|---|---|---|---|---|---|
| Candidate observations below T (of 10) | 7 | 8 | 9 | 10 | 10 | 10 |
| GLO observations below T (of 22) | 0 | 0 | 2 | 2 | 3 | 4 |

The GLO observations that fall below T are the non-water-margin mixtures of section 5 (and B118
2019-05-18 from 0.35). A cut would therefore also reject real lakes on dates when their outline
spills onto margins. Applied per pixel instead of per observation, it would change outlines and
areas; that is untested.

### 8–11. Offline 0.5.0 test, GLO lakes, unmapped candidates, what needs Earth Engine
- **Stored data are insufficient.** Stored rows hold pixel counts (water, clear, snow, obscured), the
  Otsu threshold and separability. Zone histograms hold MNDWI only. No stored value gives NIR or green
  reflectance, so no visible/NIR rule can be applied to the full 0.5.0 result offline.
- **Recall of the 46 GLO lakes: Requires Earth Engine.**
  - A per-observation rule can only remove water observations, so recall can only stay at 33/46
    or fall.
  - The 6 registry lakes are unaffected. The 27 found through candidate bodies need their season
    water observations measured.
- **Exactly which GLO lakes would be lost: Requires Earth Engine.**
  - At observation level, 2 of 22 reference observations fall below any cut above 0.175: B107
    (GLO_86.93728_27.81737) and B62 (GLO_86.91506_27.82769). Those lakes have 18 and 94 exact
    May–November water dates, so whether they would be lost is not determinable here.
- **Unmapped candidates affected:** the 0.5.0 run has exactly these 5 unmapped candidates.
  - For a cut that rejects every candidate observation measured here (mean NDWI above 0.201):
    - **B401 would be removed.** Its 2020-10-09 and 2022-08-25 are 2 of its 3 exact dates, leaving
      water in 1 year.
    - **B416 would be removed.** Its 2019-10-05 is its only 2019 date, so at most 2 years remain.
    - **B195, B206 and B115: Requires Earth Engine.** Their unmeasured exact dates still span 3 or
      more years.
- **Other false positives:** none among the unmapped: all other 35 candidates match GLO lakes.
  Whether any GLO-matched candidate observations are snow/ice: **Requires Earth Engine**.
- **Other false negatives:** **Requires Earth Engine** (the full observation set). The evidence here is
  that 2–3 of 22 reference observations would be rejected.
- **Estimate for the full offline test:**
  - All 106 followed bodies with May–November water: 2,363 water observations on **271 dates**.
    That is about 271 requests (one date per request), or up to 542 if outlines and statistics are
    separate requests. At the 0.4.0 scan's rate (1,320 requests in 5 h 53 min), roughly 1.2–2.4 h.
  - The 40 candidates alone: 2,238 observations on 261 dates. That is enough for STABLE_NEW
    removals and recall; the full set also covers the EMERGING edge case.
  - Not run.

### 12. What this means for the Purepu backtest
- **Strong enough to inform a hypothesis:**
  - On their review dates, all five Imja unmapped candidates are snow/ice surfaces (shaded snow, or
    dirty/wet snow or ice), not open water.
  - They pass because NIR < 0.25 keeps them out of the snow test while MNDWI (= NDSI) stays high.
  - Visible/NIR contrast (NDWI green–NIR) is the physically expected discriminator.
  - Pre-register this before Purepu, and record the NDWI statistics of each candidate observation
    there as a diagnostic.
- **Insufficient to freeze or change a rule:**
  - The sample is small: 5 candidates, 10 observations, 22 reference observations, one tile.
  - The groups overlap with no margin.
  - Real-lake observations whose outlines spill onto margins would also be rejected.
  - The full-tile effect on recall and false positives is unmeasured (Requires Earth Engine), and
    per-pixel application is untested.
  - Any value tuned here would be fitted to these five. Following the research rules (matched
    comparisons, whole-region hold-out), a rule, if any, should be chosen before Purepu and judged
    there.
- **Not changed by this diagnostic:** discovery rules, configuration, code, and the 0.5.0 result.

## Phase 6: Purepu backtest (dry run, frozen discovery-scan@0.5.0)
**Question:** would Sachet have flagged the supraglacial lake on Purepu Glacier (Tibet) before the 8 July 2025
Bhote Koshi flood, and if so, how early? Run under the frozen discovery-scan@0.5.0 rules at `aa4d1a4`, decided
before this backtest. **No discovery setting, threshold, filter, zone, measurement method, classification rule
or code was changed.** The NDWI hypothesis recorded in `77573b7` was logged as a diagnostic only.

### 1–2. Purepu lake, sources, and its relation to Rasuwagadhi
- **Location:** 28.402561° N, 85.646705° E, 5,160 m asl; supraglacial lake on Purepu Glacier, Lendhe
  catchment, Bhote Koshi; China, transboundary to Nepal. Source: HI-RISK *Rapid Hazard Assessment Report CN1*
  (Qiao Liu, Amrit Thapa, Jakob Steiner; updated 9 July 2025),
  https://hirisk.org/wp-content/uploads/2025/07/RHA_CN1_PurepuGLOF-2.pdf. The report says (Sentinel-2):
  - no significant lake before March 2025; 525,000 m² by 10 June 2025, 638,000 m² on 7 July, 435,000 m² on
    8 July while draining;
  - the lake formed about midway along the glacier tongue at about 5,100 m, 35 km upstream of the border post;
  - first reported impact at Rasuwagadhi 03:15 NPT on 8 July (= 21:30 UTC on 7 July).
- Xu et al., *Brief communication: Repeated supraglacial lake drainage from the Purepu Glacier system,
  central Himalaya*, EGUsphere preprint, 2026,
  https://egusphere.copernicus.org/preprints/2026/egusphere-2026-4065/egusphere-2026-4065.pdf
  (PlanetScope):
  - on the debris-covered tongue, about 31 km from the Rasuwagadhi Friendship Bridge;
  - a 2023 drainage between 12 and 15 July, and the 8 July 2025 GLOF;
  - pre-drainage area 0.701 ± 0.146 km² (2023) and 0.717 ± 0.164 km² (2025);
  - no large lake in 2021, 2022 or 2024.
- Kathmandu Post, 11 July 2025, citing DHM and ICIMOD:
  https://kathmandupost.com/province-no-3/2025/07/11/supraglacial-lake-outburst-in-tibet-caused-bhotekoshi-flooding
  (5,150 m, about 36 km upstream, 0.75 km² before and 0.61 km² after).
- The sources differ slightly (31–36 km; 5,100–5,160 m; 0.64–0.75 km²); each is quoted as published. GLO
  (2017–2024) has no large lake there: the nearest entries are ponds of 0.004 km² (2022, 182 m) and 0.009 km²
  (2021, 642 m).
- **Rasuwagadhi** (28.27741° N, 85.37768° E) lies 29.8 km in a straight line south-west of the lake.

### 3–5. Tile, frozen code, date range
- **Tile T85.50E28.25N** (85.50–85.75° E, 28.25–28.50° N), from the existing 0.25° grid (`tileGrid`). The lake
  is 10.1–17.0 km from every tile edge, so one tile suffices.
  - T85.25E28.25N (Rasuwagadhi and the lower flood path) is not needed for the lake.
  - No registry lake lies in either tile. No tile definition or code was changed: `scan-tile --lon/--lat`.
- **Frozen code:** run from a clean git worktree at `aa4d1a4` (`.worktrees/aa4d1a4`, excluded locally via
  `.git/info/exclude`, not committed). The worktree was removed on 1 Oct, after confirming it held nothing
  beyond `aa4d1a4`'s tracked files. The analysis scripts import from it: to rerun them, recreate it with
  `git worktree add --detach .worktrees/aa4d1a4 aa4d1a4`.
  - The discovery config SHA-256 is `249e40d4…`, identical to `aa4d1a4`'s.
  - Histograms were written to the main tree's `runs/discovery/histograms` (`DISCOVERY_HISTOGRAM_DIR`).
  - The run record with all file hashes is `runs/discovery/purepu-v050.run.txt`.
- **Date range:** `--start 2016-01-01 --end 2025-07-08`. The end is exclusive (Earth Engine `filterDate`), so the
  last scene is 2025-07-07 04:52 UTC, 16.6 h before the first reported impact. The maintainer chose this end
  so that the 7 July scene is included.
  - Dates: 1,030 listed (2016-01-14 → 2025-07-07); 50 skipped as ≥ 95 % cloudy; **980 used**.
  - One granule (T45RUM) per date, from two orbits (about 137 dates a year from 2019).

### 6–8. Workload actually run, requests, runtime
- **Locate step:** 30,899 outlines located; 26,634 dropped as steep; 681 bodies merged.
  - Removed before following: 44 above the elevation ceiling, 13 river.
  - **624 bodies followed** (under the 800-body guard); 980 × 624 = **611,520 date–body pairs**.
  - Locating check: GLO > 0.028 km² 22/23 survive the static filters.
- **Passes:**
  - Pass 1 (`6abd1b69cdd46ee9078cc386`, 14:23–05:23 UTC): 2,053 Earth Engine requests (86 failed attempts
    retried), 900 min. 18 dates (2019-08-29 to 2019-10-18) were left as gaps.
    - The cause was the Mac sleeping on battery from 16:22 UTC: requests timed out. Before that the run took
      0.66 min per date (160 dates in 106 min).
  - Pass 2, refill with the same command (`6abdeea0faa07d8993da700b`): 83 requests, 71 min. It filled 17 of
    the 18 gaps; 2019-09-05 failed again with an Earth Engine internal error.
  - Pass 3 (`6abdff958131eaeaa9da9dc4`): 38 requests, 11 min. It filled 2019-09-05: **0 gaps**.
- **Requests:** 1 (date listing for the estimate) + 2,053 + 83 + 38 + 28 (NDWI diagnostic) = **2,203**, against
  an estimate of about 2,000 plus 20–40.
- **Storage:** Atlas 218.8 → **325.7 MB of 512 MB** (+107 MB; estimate +45 to +141). Histogram files 42 MB
  locally. Candidates stored: 0 (dry run).
- **Result:** 66 candidates flagged for review (3 EMERGING, 63 STABLE_NEW; 24 unmapped).
  - Removed by classification: too_small 435, only_frozen 47, not_persistent 76.
  - Filling the gaps changed only B59 and B107 (too_small → not_persistent); the candidates are identical
    across passes.
- **Outputs** (local, git-ignored): `runs/discovery/purepu-v050.{json,log}` (final), `purepu-v050-pass1.*`,
  `purepu-v050-pass2.*`, `purepu-v050.guard.*`, and `runs/discovery/purepu-analysis/` (reports and scripts).

### 9–15. Purepu result: observed
- **Detected: yes, flagged for review as STABLE_NEW.**
  - Body **B15** is the only followed body whose footprint contains the published point. Its centre is
    85.64479° E, 28.40539° N, at 5,130 m.
  - Inventory label "Known lake (in GLO)": a 0.004 km² GLO pond from 2022 (GLO_85.64606_28.40409) lies inside
    it.
  - **It is never EMERGING.**
- **First flag date: 2022-05-05.** That is the first date on which the frozen rules, applied to the stored rows
  up to that date, label B15 STABLE_NEW: exact May–November water in a third year (2019, 2020, 2022).
  - **Lead time to the first reported impact (2025-07-07 21:30 UTC): 1,159.7 days (3.18 years).** This is the
    time from a screening flag for review; it is not a warning, nor a forecast of when the lake would burst.
  - Assumption: the bodies, footprints and static facts are those of this scan, which ends 2025-07-08. A scan
    that ended in May 2022 would have located bodies with less data and might differ. Confirming that needs
    re-scans ending at earlier dates (**Requires Earth Engine**: each re-scan re-locates and recomputes the
    rows of any body whose footprint changes, up to the size of this scan; not run).
- **Why STABLE_NEW and not EMERGING:** the rule that kept B15 from EMERGING is **glacier adjacency**
  (`near_glacier_perennial_ice_share`):
  - perennial ice within 150 m (snow/ice in ≥ 80 % of clear July–October 2024 observations) is 0.0000056 of
    the ring, below 0.01;
  - this is the documented blind spot: debris-covered glacier ice is not detected as perennial ice;
  - every other EMERGING condition passed at every snapshot below (exact May–November run ≥ 3, growth beyond the
    combined σ).
  - Counterfactual, **diagnosis only, not applied**: with only that fact changed to "near glacier", the same
    rows give EMERGING from 2022-05-05 onwards, except 2023-06-01 to 06-08.
  - The run compares the first exact observation (2019-05-23) with the latest. No exact May–November no-water
    date ever broke it, because the dates between seasons are not separable, frozen or obscured.

Label of B15 from the stored rows up to each date:

| Rows up to | Label | Years with exact May–Nov water | Run (exact obs.) | First → last area (m²) | Growth vs σ (m²) | Failed rule(s) |
|---|---|---|---|---|---|---|
| 2022-05-05 | STABLE_NEW | 2019, 2020, 2022 | 4 (2019-05-23 → 2022-05-05) | 75,659 → 155,649 | 79,990 vs 25,574 | near_glacier_perennial_ice_share |
| 2023-06-26 | STABLE_NEW | 2019, 2020, 2022, 2023 | 11 (2019-05-23 → 2023-06-26) | 75,659 → 297,973 | 222,314 vs 32,503 | near_glacier_perennial_ice_share |
| 2023-07-16 | STABLE_NEW | 2019, 2020, 2022, 2023 | 12 (2019-05-23 → 2023-07-16) | 75,659 → 339,273 | 263,614 vs 34,252 | near_glacier_perennial_ice_share |
| 2023-07-31 | STABLE_NEW | 2019, 2020, 2022, 2023 | 13 (2019-05-23 → 2023-07-31) | 75,659 → 171,100 | 95,441 vs 26,414 | near_glacier_perennial_ice_share |
| 2023-11-30 | STABLE_NEW | 2019, 2020, 2022, 2023 | 13 (2019-05-23 → 2023-07-31) | 75,659 → 171,100 | 95,441 vs 26,414 | near_glacier_perennial_ice_share |
| 2025-05-26 | STABLE_NEW | 2019, 2020, 2022, 2023, 2025 | 14 (2019-05-23 → 2025-05-26) | 75,659 → 111,300 | 35,641 vs 22,992 | near_glacier_perennial_ice_share |
| 2025-06-10 | STABLE_NEW | 2019, 2020, 2022, 2023, 2025 | 15 (2019-05-23 → 2025-06-10) | 75,659 → 160,900 | 85,241 vs 25,862 | near_glacier_perennial_ice_share |
| 2025-06-28 | STABLE_NEW | 2019, 2020, 2022, 2023, 2025 | 17 (2019-05-23 → 2025-06-28) | 75,659 → 461,095 | 385,436 vs 38,957 | near_glacier_perennial_ice_share |
| 2025-07-07 | STABLE_NEW | 2019, 2020, 2022, 2023, 2025 | 19 (2019-05-23 → 2025-07-07) | 75,659 → 451,029 | 375,369 vs 38,590 | near_glacier_perennial_ice_share |

**Full water series of B15** (all 31 water-state dates; area = water pixels in the footprint at that date's
lake-zone Otsu threshold; ± = 0.5 × perimeter × 20 m; lower bound = more than 10 % of the footprint obscured;
December–April = ice-covered extent, not open water, used in no decision):

| Date | Season | Area (m²) | ± (m²) | Lower bound | Obscured | Scene (COPERNICUS/S2_SR_HARMONIZED) |
|---|---|--:|--:|---|--:|---|
| 2019-05-23 | May–Nov | 75,659 | 14,626 | no | 1.0 % | `20190523T044709_20190523T044950_T45RUM` |
| 2019-05-28 | May–Nov | 78,000 | 14,851 | no | 0.0 % | `20190528T044701_20190528T045422_T45RUM` |
| 2020-06-11 | May–Nov | 71,897 | 14,258 | no | 4.5 % | `20200611T044711_20200611T045538_T45RUM` |
| 2022-04-07 | Dec–Apr (ice-covered) | 67,253 | 13,790 | no | 0.0 % | `20220407T044659_20220407T045210_T45RUM` |
| 2022-04-12 | Dec–Apr (ice-covered) | 89,096 | 15,872 | no | 0.0 % | `20220412T044701_20220412T045545_T45RUM` |
| 2022-04-25 | Dec–Apr (ice-covered) | 121,349 | 18,523 | no | 0.0 % | `20220425T045701_20220425T050410_T45RUM` |
| 2022-05-02 | May–Nov | 109,312 | 17,580 | yes | 34.1 % | `20220502T044711_20220502T045548_T45RUM` |
| 2022-05-05 | May–Nov | 155,649 | 20,978 | no | 0.0 % | `20220505T045701_20220505T050410_T45RUM` |
| 2022-05-07 | May–Nov | 91,000 | 16,040 | yes | 40.4 % | `20220507T044659_20220507T045336_T45RUM` |
| 2022-05-12 | May–Nov | 81,300 | 15,161 | yes | 46.3 % | `20220512T044701_20220512T044703_T45RUM` |
| 2023-06-01 | May–Nov | 72,600 | 14,327 | no | 0.0 % | `20230601T044659_20230601T045722_T45RUM` |
| 2023-06-09 | May–Nov | 145,400 | 20,276 | no | 0.0 % | `20230609T045701_20230609T050432_T45RUM` |
| 2023-06-11 | May–Nov | 122,459 | 18,608 | no | 0.0 % | `20230611T044709_20230611T045105_T45RUM` |
| 2023-06-14 | May–Nov | 122,402 | 18,603 | yes | 41.7 % | `20230614T045659_20230614T050219_T45RUM` |
| 2023-06-16 | May–Nov | 167,700 | 21,775 | no | 0.0 % | `20230616T044701_20230616T044934_T45RUM` |
| 2023-06-19 | May–Nov | 250,322 | 26,604 | no | 0.3 % | `20230619T045701_20230619T050750_T45RUM` |
| 2023-06-21 | May–Nov | 228,057 | 25,393 | no | 0.0 % | `20230621T044659_20230621T045100_T45RUM` |
| 2023-06-26 | May–Nov | 297,973 | 29,026 | no | 0.0 % | `20230626T044701_20230626T045632_T45RUM` |
| 2023-07-09 | May–Nov | 320,416 | 30,099 | yes | 26.7 % | `20230709T045701_20230709T050759_T45RUM` |
| 2023-07-16 | May–Nov | 339,273 | 30,972 | no | 0.0 % | `20230716T044701_20230716T045814_T45RUM` |
| 2023-07-29 | May–Nov | 159,700 | 21,249 | yes | 22.2 % | `20230729T045701_20230729T050900_T45RUM` |
| 2023-07-31 | May–Nov | 171,100 | 21,995 | no | 0.0 % | `20230731T044709_20230731T045105_T45RUM` |
| 2025-05-16 | May–Nov | 82,000 | 15,227 | yes | 19.0 % | `20250516T044721_20250516T044845_T45RUM` |
| 2025-05-26 | May–Nov | 111,300 | 17,740 | no | 0.1 % | `20250526T044721_20250526T045731_T45RUM` |
| 2025-06-10 | May–Nov | 160,900 | 21,329 | no | 0.0 % | `20250610T044659_20250610T045938_T45RUM` |
| 2025-06-15 | May–Nov | 220,956 | 24,995 | no | 2.5 % | `20250615T044721_20250615T044845_T45RUM` |
| 2025-06-20 | May–Nov | 209,867 | 24,359 | yes | 34.0 % | `20250620T044659_20250620T045314_T45RUM, 20250620T050231_20250620T050840_T45RUM` |
| 2025-06-25 | May–Nov | 224,607 | 25,200 | yes | 24.2 % | `20250625T044721_20250625T045912_T45RUM` |
| 2025-06-28 | May–Nov | 461,095 | 36,107 | no | 0.0 % | `20250628T045721_20250628T050829_T45RUM` |
| 2025-07-05 | May–Nov | 458,206 | 35,994 | no | 0.0 % | `20250705T044721_20250705T045941_T45RUM` |
| 2025-07-07 | May–Nov | 451,029 | 35,711 | no | 3.1 % | `20250707T045241_20250707T045238_T45RUM` |

- The other 949 dates: not separable 399, obscured 277, frozen 140, partly frozen 133. **Winter ice-covered
  series:** 2022-04-07 67,253 ± 13,790; 2022-04-12 89,096 ± 15,872; 2022-04-25 121,349 ± 18,523 m² (all exact).
- Sachet's B15 area on 7 July 2025 (0.451 km²) is below the published 0.64–0.75 km².
  - Two bodies touching B15's footprint also held water that day: B230 30,942 m² and B476 19,681 m². Both
    are not_persistent, as is B102, which held 23,182 m² on 5 July.
  - So part of the lake system lies in other bodies. Footprint and threshold effects are not separated here.

**Evidence of B15** (as the scan selected it: the last exact May–November water date of each year) and the NDWI
diagnostic:

| Evidence date | Scene | Evidence area (outline pixels × 100 m²) | NDWI mean | NDWI p90 |
|---|---|--:|--:|--:|
| 2019-05-28 | `20190528T044701_20190528T045422_T45RUM` | 78,000 | 0.399 | 0.483 |
| 2020-06-11 | `20200611T044711_20200611T045538_T45RUM` | 72,000 | 0.395 | 0.531 |
| 2022-05-05 | `20220505T045701_20220505T050410_T45RUM` | 155,700 | 0.162 | 0.218 |
| 2023-07-31 | `20230731T044709_20230731T045105_T45RUM` | 171,100 | 0.278 | 0.310 |
| 2025-07-07 | `20250707T045241_20250707T045238_T45RUM` | 452,000 | 0.291 | 0.347 |

### 2023 (stored rows, no extra Earth Engine)
- **Observed:** exact water from 2023-06-01 (72,600 m²), rising to **339,273 ± 30,972 m² on 2023-07-16**
  (0 % obscured). Then 07-21 and 07-26 were obscured, 07-29 was 159,700 m² (lower bound) and 07-31 was
  171,100 m². May 2023 was frozen, partly frozen, obscured or not separable.
- B15 was already STABLE_NEW (since 2022-05-05) throughout 2023. No rule flagged growth: EMERGING was blocked
  by glacier adjacency, as in 2025 (snapshots 2023-06-26, 07-16 and 07-31 above).
- **Observed versus published:** Sachet sees the area fall between 16 and 29 July 2023. Xu et al. constrain
  the 2023 drainage to 12–15 July (PlanetScope). This difference is not resolved here.

### 15–16. NDWI diagnostic and all candidates in the tile
- **NDWI diagnostic** (`runs/discovery/purepu-analysis/ndwi-evidence.json`, 28 requests):
  - For each of the 402 evidence observations of the 66 candidates, the evidence outline was rebuilt with
    the frozen `evidenceOutlines`. Its area equals the scan's evidence area for 402 of 402.
  - NDWI = (B3 − B8)/(B3 + B8), unweighted mean and 90th percentile over the outline's 10 m pixels.
  - It ran after the scan and influenced no decision.
  - Overall: 130 of 402 observations have a mean below 0.30, and 101 have a 90th percentile below 0.25.
- **Candidates** (all 66, EMERGING first; areas from exact May–November observations; first flag = first date
  the rows up to it give a candidate label, with the same assumption as for B15):

| ID | Label | Inventory | Elev. (m) | Years with exact May–Nov water | Exact / lower-bound / ice-covered obs. | Area range, exact obs. (km²) | First flag (rows) | Evidence dates | NDWI mean (evidence) | NDWI p90 (evidence) |
|---|---|---|--:|---|---|---|---|---|---|---|
| B35 | EMERGING | GLO_85.5839_28.4596 | 5,160 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 57 / 12 / 5 | 0.059 ± 0.013 to 0.152 ± 0.021 | 2018-09-18 | 2016-10-23, 2017-10-15, 2018-10-18, 2019-06-17, 2020-10-02, 2020-10-17, 2021-08-18, 2023-09-27, 2024-06-10, 2025-07-05 | 0.121 to 0.403 | 0.142 to 0.526 |
| B49 | EMERGING | GLO_85.71611_28.2867 | 4,792 | 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 121 / 12 / 72 | 0.019 ± 0.007 to 0.066 ± 0.014 | 2019-05-28 | 2017-10-15, 2019-06-12, 2019-11-22, 2020-10-09, 2021-09-19, 2022-09-04, 2023-09-07, 2023-11-11, 2024-06-13, 2025-07-05 | 0.212 to 0.535 | 0.366 to 0.717 |
| B72 | EMERGING | GLO_85.56938_28.37204 | 5,135 | 2020, 2021, 2022, 2023, 2024, 2025 | 24 / 1 / 4 | 0.049 ± 0.012 to 0.073 ± 0.014 | 2022-07-04 | 2020-08-18, 2020-10-04, 2020-10-09, 2020-10-24, 2020-10-29, 2021-10-12, 2022-07-04, 2023-09-02, 2024-07-30, 2025-07-05 | 0.318 to 0.739 | 0.409 to 0.850 |
| B14 | STABLE_NEW | GLO_85.51941_28.46774 | 4,447 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 176 / 17 / 47 | 0.404 ± 0.034 to 0.464 ± 0.036 | 2018-09-18 | 2016-11-22, 2017-11-29, 2018-11-29, 2019-11-24, 2020-11-13, 2021-11-16, 2022-11-28, 2023-11-26, 2024-11-30, 2025-07-05 | 0.349 to 0.681 | 0.376 to 0.811 |
| B15 (Purepu) | STABLE_NEW | GLO_85.64606_28.40409 | 5,130 | 2019, 2020, 2022, 2023, 2025 | 19 / 9 / 3 | 0.072 ± 0.014 to 0.461 ± 0.036 | 2022-05-05 | 2019-05-28, 2020-06-11, 2022-05-05, 2023-07-31, 2025-07-07 | 0.162 to 0.399 | 0.218 to 0.531 |
| B17 | STABLE_NEW | unmapped | 5,367 | 2020, 2023, 2024 | 3 / 0 / 0 | 0.218 ± 0.025 to 0.274 ± 0.028 | 2024-07-30 | 2020-08-18, 2023-09-02, 2024-07-30 | 0.002 to 0.063 | 0.060 to 0.142 |
| B18 | STABLE_NEW | GLO_85.56344_28.4263 | 4,859 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 166 / 16 / 64 | 0.159 ± 0.021 to 0.306 ± 0.029 | 2018-09-18 | 2016-11-22, 2017-11-29, 2018-11-29, 2019-11-24, 2020-11-01, 2021-11-28, 2022-11-28, 2023-11-26, 2024-11-30, 2025-07-05 | 0.118 to 0.591 | 0.137 to 0.736 |
| B21 | STABLE_NEW | unmapped | 5,357 | 2020, 2022, 2023, 2024, 2025 | 20 / 8 / 1 | 0.075 ± 0.015 to 0.159 ± 0.021 | 2023-08-30 | 2020-08-30, 2022-08-25, 2023-09-14, 2024-07-30, 2025-07-07 | -0.005 to 0.065 | 0.033 to 0.095 |
| B23 | STABLE_NEW | GLO_85.58797_28.40448 | 5,269 | 2020, 2022, 2023, 2024, 2025 | 8 / 19 / 4 | 0.161 ± 0.021 to 0.200 ± 0.024 | 2023-08-30 | 2020-08-30, 2022-08-25, 2023-09-02, 2024-07-30, 2025-07-05 | 0.485 to 0.683 | 0.607 to 0.832 |
| B25 | STABLE_NEW | GLO_85.55148_28.43718 | 5,303 | 2020, 2022, 2023 | 5 / 2 / 0 | 0.262 ± 0.027 to 0.281 ± 0.028 | 2023-08-30 | 2020-10-27, 2022-09-04, 2023-09-02 | 0.076 to 0.111 | 0.107 to 0.157 |
| B29 | STABLE_NEW | unmapped | 5,369 | 2022, 2023, 2025 | 3 / 5 / 0 | 0.202 ± 0.024 to 0.222 ± 0.025 | 2025-07-05 | 2022-09-04, 2023-08-30, 2025-07-05 | 0.059 to 0.088 | 0.093 to 0.138 |
| B30 | STABLE_NEW | GLO_85.56237_28.47604 | 5,328 | 2020, 2022, 2023, 2024, 2025 | 9 / 3 / 0 | 0.186 ± 0.023 to 0.214 ± 0.025 | 2023-08-30 | 2020-08-18, 2022-09-04, 2023-09-02, 2024-07-30, 2025-07-07 | 0.040 to 0.119 | 0.076 to 0.153 |
| B32 | STABLE_NEW | unmapped | 5,201 | 2020, 2022, 2023, 2024, 2025 | 5 / 4 / 0 | 0.222 ± 0.025 to 0.240 ± 0.026 | 2023-09-02 | 2020-08-30, 2022-09-04, 2023-09-02, 2024-07-30, 2025-07-05 | 0.068 to 0.144 | 0.103 to 0.187 |
| B36 | STABLE_NEW | unmapped | 5,231 | 2022, 2023, 2024, 2025 | 6 / 1 / 0 | 0.136 ± 0.020 to 0.164 ± 0.022 | 2024-06-10 | 2022-09-04, 2023-09-02, 2024-06-15, 2025-07-07 | 0.045 to 0.095 | 0.088 to 0.150 |
| B41 | STABLE_NEW | unmapped | 5,146 | 2020, 2022, 2023, 2024, 2025 | 9 / 6 / 0 | 0.072 ± 0.014 to 0.093 ± 0.016 | 2023-07-16 | 2020-08-30, 2022-08-25, 2023-09-02, 2024-08-17, 2025-07-05 | 0.068 to 0.151 | 0.138 to 0.208 |
| B45 | STABLE_NEW | GLO_85.53906_28.35816 | 4,401 | 2018, 2019, 2022, 2023 | 8 / 28 / 5 | 0.091 ± 0.016 to 0.099 ± 0.017 | 2022-08-25 | 2018-09-18, 2019-10-13, 2022-08-25, 2023-10-09 | 0.849 to 0.967 | 0.908 to 1.000 |
| B54 | STABLE_NEW | GLO_85.56899_28.39725 | 5,279 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 45 / 3 / 8 | 0.071 ± 0.014 to 0.094 ± 0.016 | 2018-09-18 | 2016-11-22, 2017-10-15, 2018-11-29, 2019-11-24, 2020-11-01, 2021-10-14, 2022-09-04, 2023-10-09, 2024-09-18, 2025-07-05 | 0.397 to 0.853 | 0.553 to 0.995 |
| B56 | STABLE_NEW | GLO_85.52184_28.41662 | 5,201 | 2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 46 / 5 / 3 | 0.066 ± 0.014 to 0.088 ± 0.016 | 2019-10-05 | 2016-11-22, 2018-11-04, 2019-11-02, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-09, 2024-08-17, 2025-07-05 | 0.480 to 0.791 | 0.627 to 0.941 |
| B64 | STABLE_NEW | GLO_85.75047_28.27947 | 5,331 | 2017, 2018, 2020, 2021, 2022, 2023, 2024, 2025 | 51 / 18 / 34 | 0.010 ± 0.005 to 0.030 ± 0.009 | 2020-08-08 | 2017-10-15, 2018-11-07, 2020-11-01, 2021-10-14, 2022-09-29, 2023-09-14, 2024-09-18, 2025-07-07 | 0.284 to 0.534 | 0.448 to 0.842 |
| B65 | STABLE_NEW | unmapped | 5,004 | 2022, 2023, 2024, 2025 | 21 / 4 / 0 | 0.025 ± 0.008 to 0.051 ± 0.012 | 2024-06-08 | 2022-09-22, 2023-09-02, 2024-07-30, 2025-07-07 | 0.053 to 0.077 | 0.088 to 0.116 |
| B66 | STABLE_NEW | GLO_85.70172_28.28234 | 5,045 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 73 / 12 / 21 | 0.054 ± 0.012 to 0.066 ± 0.014 | 2018-09-18 | 2016-11-22, 2017-10-15, 2018-11-12, 2019-11-24, 2020-11-28, 2021-10-14, 2022-08-25, 2023-09-14, 2024-09-18, 2025-07-07 | 0.493 to 0.845 | 0.529 to 0.931 |
| B67 | STABLE_NEW | GLO_85.58127_28.35591 | 5,164 | 2021, 2023, 2024, 2025 | 6 / 0 / 23 | 0.042 ± 0.011 to 0.050 ± 0.012 | 2024-09-18 | 2021-09-19, 2023-10-09, 2024-09-18, 2025-07-05 | 0.712 to 0.971 | 0.831 to 1.000 |
| B70 | STABLE_NEW | GLO_85.70249_28.31321 | 4,938 | 2022, 2023, 2024 | 11 / 3 / 0 | 0.012 ± 0.006 to 0.020 ± 0.008 | 2024-06-10 | 2022-09-29, 2023-06-16, 2024-06-10 | 0.211 to 0.332 | 0.229 to 0.404 |
| B73 | STABLE_NEW | GLO_85.63156_28.31982 | 5,308 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 83 / 12 / 53 | 0.039 ± 0.011 to 0.065 ± 0.014 | 2018-09-18 | 2016-11-22, 2017-11-29, 2018-11-29, 2019-11-24, 2020-11-28, 2021-10-14, 2022-09-29, 2023-11-26, 2024-09-18, 2025-07-05 | 0.166 to 0.963 | 0.216 to 1.000 |
| B75 | STABLE_NEW | GLO_85.63308_28.31031 | 5,199 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 114 / 3 / 79 | 0.036 ± 0.010 to 0.065 ± 0.014 | 2018-09-18 | 2016-11-22, 2017-11-29, 2018-11-29, 2019-11-24, 2020-11-28, 2021-10-14, 2022-09-29, 2023-11-26, 2024-09-18, 2025-07-05 | 0.134 to 0.977 | 0.178 to 1.000 |
| B76 | STABLE_NEW | GLO_85.61827_28.35186 | 5,124 | 2020, 2022, 2023, 2024, 2025 | 12 / 3 / 0 | 0.065 ± 0.014 to 0.086 ± 0.016 | 2023-08-30 | 2020-08-30, 2022-08-25, 2023-09-14, 2024-07-30, 2025-07-05 | 0.148 to 0.320 | 0.177 to 0.459 |
| B81 | STABLE_NEW | GLO_85.53193_28.43182 | 5,247 | 2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 63 / 9 / 6 | 0.035 ± 0.010 to 0.056 ± 0.013 | 2019-10-10 | 2016-11-22, 2018-11-04, 2019-11-02, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-14, 2024-09-18, 2025-07-05 | 0.299 to 0.975 | 0.339 to 1.000 |
| B86 | STABLE_NEW | unmapped | 5,144 | 2021, 2022, 2023 | 6 / 3 / 0 | 0.018 ± 0.007 to 0.027 ± 0.009 | 2023-08-30 | 2021-10-07, 2022-08-25, 2023-09-02 | 0.001 to 0.082 | 0.060 to 0.130 |
| B90 | STABLE_NEW | GLO_85.69214_28.32257 | 5,010 | 2016, 2017, 2019, 2020, 2022 | 28 / 2 / 9 | 0.015 ± 0.007 to 0.023 ± 0.008 | 2019-05-28 | 2016-11-22, 2017-10-15, 2019-10-28, 2020-09-12, 2022-09-29 | 0.382 to 0.522 | 0.504 to 0.793 |
| B93 | STABLE_NEW | unmapped | 5,696 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 52 / 0 / 31 | 0.031 ± 0.009 to 0.054 ± 0.012 | 2018-09-18 | 2016-11-22, 2017-11-22, 2018-11-27, 2019-11-14, 2020-11-01, 2021-11-16, 2022-11-28, 2023-11-23, 2024-06-05, 2025-07-05 | 0.140 to 0.635 | 0.218 to 0.878 |
| B94 | STABLE_NEW | GLO_85.51798_28.40198 | 5,000 | 2020, 2021, 2023, 2024, 2025 | 12 / 5 / 0 | 0.032 ± 0.010 to 0.052 ± 0.012 | 2023-08-30 | 2020-10-07, 2021-09-19, 2023-09-12, 2024-07-30, 2025-07-05 | 0.550 to 0.755 | 0.604 to 0.857 |
| B97 | STABLE_NEW | GLO_85.63153_28.39712 | 5,399 | 2018, 2019, 2020, 2022, 2024 | 26 / 3 / 56 | 0.027 ± 0.009 to 0.041 ± 0.011 | 2020-09-04 | 2018-11-29, 2019-11-22, 2020-10-27, 2022-09-04, 2024-09-18 | 0.435 to 0.857 | 0.549 to 0.940 |
| B98 | STABLE_NEW | GLO_85.70967_28.291 | 4,803 | 2021, 2022, 2023, 2024, 2025 | 56 / 5 / 21 | 0.018 ± 0.007 to 0.048 ± 0.012 | 2023-06-01 | 2021-09-12, 2022-09-04, 2023-11-26, 2024-09-18, 2025-07-05 | 0.184 to 0.374 | 0.267 to 0.545 |
| B100 | STABLE_NEW | GLO_85.59072_28.3895 | 5,162 | 2023, 2024, 2025 | 5 / 0 / 0 | 0.019 ± 0.007 to 0.022 ± 0.008 | 2025-07-05 | 2023-09-02, 2024-07-30, 2025-07-05 | 0.433 to 0.492 | 0.495 to 0.569 |
| B103 | STABLE_NEW | GLO_85.53193_28.42043 | 5,217 | 2018, 2020, 2021, 2022, 2023, 2024, 2025 | 29 / 5 / 3 | 0.022 ± 0.008 to 0.029 ± 0.009 | 2021-09-19 | 2018-09-18, 2020-11-01, 2021-10-14, 2022-09-29, 2023-09-02, 2024-09-18, 2025-07-05 | 0.524 to 0.716 | 0.629 to 0.799 |
| B104 | STABLE_NEW | GLO_85.68533_28.32825 | 5,250 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 97 / 3 / 17 | 0.024 ± 0.008 to 0.034 ± 0.010 | 2018-09-18 | 2016-11-22, 2017-10-15, 2018-11-12, 2019-11-24, 2020-11-28, 2021-10-14, 2022-09-29, 2023-09-27, 2024-09-18, 2025-07-07 | 0.359 to 0.713 | 0.454 to 0.846 |
| B110 | STABLE_NEW | GLO_85.68771_28.31487 | 5,081 | 2019, 2020, 2023, 2024 | 4 / 0 / 0 | 0.023 ± 0.008 to 0.032 ± 0.009 | 2023-07-16 | 2019-08-04, 2020-08-08, 2023-07-16, 2024-06-25 | 0.117 to 0.185 | 0.245 to 0.375 |
| B123 | STABLE_NEW | unmapped | 5,281 | 2020, 2023, 2024 | 12 / 0 / 1 | 0.068 ± 0.014 to 0.076 ± 0.015 | 2024-06-08 | 2020-08-30, 2023-11-11, 2024-08-17 | 0.087 to 0.111 | 0.121 to 0.129 |
| B125 | STABLE_NEW | unmapped | 5,654 | 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 40 / 12 / 16 | 0.014 ± 0.006 to 0.022 ± 0.008 | 2020-08-18 | 2018-11-09, 2019-09-08, 2020-10-29, 2021-10-09, 2022-09-04, 2023-09-24, 2024-09-18, 2025-07-07 | 0.331 to 0.933 | 0.509 to 1.000 |
| B129 | STABLE_NEW | unmapped | 5,386 | 2020, 2023, 2024 | 5 / 0 / 0 | 0.012 ± 0.006 to 0.026 ± 0.008 | 2024-06-15 | 2020-10-17, 2023-09-02, 2024-06-25 | 0.023 to 0.047 | 0.051 to 0.090 |
| B130 | STABLE_NEW | GLO_85.56257_28.44583 | 5,178 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 91 / 5 / 26 | 0.018 ± 0.007 to 0.028 ± 0.009 | 2018-09-18 | 2016-11-22, 2017-11-29, 2018-11-29, 2019-11-24, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-14, 2024-09-18, 2025-07-05 | 0.333 to 0.730 | 0.437 to 0.807 |
| B131 | STABLE_NEW | GLO_85.60188_28.28725 | 5,027 | 2016, 2018, 2020, 2022, 2023 | 13 / 0 / 23 | 0.020 ± 0.008 to 0.025 ± 0.008 | 2020-10-07 | 2016-11-22, 2018-11-27, 2020-11-28, 2022-07-16, 2023-09-02 | 0.263 to 0.885 | 0.327 to 0.986 |
| B140 | STABLE_NEW | GLO_85.71003_28.3089 | 4,902 | 2020, 2021, 2022, 2023, 2024 | 23 / 0 / 4 | 0.010 ± 0.005 to 0.022 ± 0.008 | 2022-06-06 | 2020-08-15, 2021-06-21, 2022-06-21, 2023-11-26, 2024-06-15 | 0.340 to 0.676 | 0.403 to 0.775 |
| B150 | STABLE_NEW | GLO_85.55972_28.4455 | 5,200 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 76 / 7 / 21 | 0.013 ± 0.006 to 0.018 ± 0.007 | 2018-09-18 | 2016-11-22, 2017-11-29, 2018-11-12, 2019-11-24, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-14, 2024-09-18, 2025-07-05 | 0.375 to 0.675 | 0.468 to 0.759 |
| B154 | STABLE_NEW | GLO_85.53469_28.43307 | 5,241 | 2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 57 / 2 / 10 | 0.013 ± 0.006 to 0.017 ± 0.007 | 2019-07-27 | 2016-11-22, 2018-11-04, 2019-11-24, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-14, 2024-09-18, 2025-07-05 | 0.336 to 0.787 | 0.411 to 0.865 |
| B161 | STABLE_NEW | GLO_85.59349_28.37877 | 5,295 | 2019, 2021, 2023, 2024 | 9 / 0 / 12 | 0.010 ± 0.005 to 0.020 ± 0.007 | 2023-07-31 | 2019-08-21, 2021-10-12, 2023-09-29, 2024-05-26 | 0.572 to 0.928 | 0.670 to 1.000 |
| B162 | STABLE_NEW | GLO_85.59298_28.37282 | 5,273 | 2019, 2021, 2022, 2023, 2024 | 11 / 0 / 10 | 0.011 ± 0.006 to 0.020 ± 0.008 | 2022-08-25 | 2019-11-12, 2021-09-19, 2022-09-04, 2023-09-02, 2024-09-18 | 0.363 to 0.846 | 0.642 to 0.995 |
| B164 | STABLE_NEW | unmapped | 5,392 | 2022, 2023, 2024 | 5 / 0 / 1 | 0.045 ± 0.011 to 0.049 ± 0.012 | 2024-06-10 | 2022-09-04, 2023-08-30, 2024-08-17 | 0.047 to 0.106 | 0.083 to 0.141 |
| B166 | STABLE_NEW | unmapped | 4,656 | 2019, 2020, 2021, 2023, 2024 | 9 / 0 / 0 | 0.030 ± 0.009 to 0.044 ± 0.011 | 2021-06-21 | 2019-05-28, 2020-06-01, 2021-06-21, 2023-06-21, 2024-05-26 | 0.294 to 0.475 | 0.349 to 0.545 |
| B171 | STABLE_NEW | GLO_85.5568_28.44812 | 5,240 | 2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 46 / 2 / 19 | 0.013 ± 0.006 to 0.034 ± 0.010 | 2019-10-13 | 2016-11-22, 2018-11-12, 2019-11-24, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-29, 2024-06-15, 2025-07-05 | 0.027 to 0.770 | 0.056 to 0.876 |
| B176 | STABLE_NEW | unmapped | 5,636 | 2019, 2020, 2022, 2023, 2024 | 29 / 4 / 5 | 0.012 ± 0.006 to 0.022 ± 0.008 | 2022-06-14 | 2019-08-21, 2020-08-30, 2022-07-16, 2023-09-02, 2024-08-17 | 0.704 to 0.911 | 0.872 to 1.000 |
| B186 | STABLE_NEW | GLO_85.60571_28.40509 | 5,239 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 86 / 10 / 5 | 0.019 ± 0.007 to 0.031 ± 0.009 | 2018-09-18 | 2016-11-22, 2017-10-15, 2018-11-29, 2019-11-24, 2020-11-01, 2021-10-14, 2022-09-29, 2023-10-14, 2024-09-18, 2025-07-05 | 0.320 to 0.577 | 0.371 to 0.627 |
| B189 | STABLE_NEW | GLO_85.5396_28.4257 | 5,158 | 2016, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 38 / 4 / 17 | 0.010 ± 0.005 to 0.016 ± 0.007 | 2019-10-10 | 2016-11-22, 2018-11-29, 2019-11-02, 2020-11-01, 2021-10-12, 2022-09-27, 2023-10-09, 2024-09-11, 2025-07-05 | 0.319 to 0.689 | 0.506 to 0.862 |
| B201 | STABLE_NEW | GLO_85.55764_28.35976 | 5,353 | 2020, 2023, 2024 | 8 / 3 / 2 | 0.022 ± 0.008 to 0.027 ± 0.009 | 2024-07-30 | 2020-08-30, 2023-09-14, 2024-08-17 | 0.149 to 0.301 | 0.398 to 0.732 |
| B205 | STABLE_NEW | GLO_85.54447_28.49683 | 4,812 | 2019, 2020, 2021, 2022, 2023, 2024 | 8 / 0 / 1 | 0.014 ± 0.006 to 0.018 ± 0.007 | 2021-09-09 | 2019-07-27, 2020-09-04, 2021-09-09, 2022-09-04, 2023-07-16, 2024-06-15 | 0.421 to 0.921 | 0.605 to 1.000 |
| B228 | STABLE_NEW | unmapped | 4,970 | 2019, 2021, 2023, 2024, 2025 | 10 / 0 / 0 | 0.010 ± 0.005 to 0.028 ± 0.009 | 2023-06-01 | 2019-07-02, 2021-06-21, 2023-06-09, 2024-06-08, 2025-07-07 | -0.011 to 0.089 | 0.019 to 0.139 |
| B247 | STABLE_NEW | GLO_85.60962_28.38935 | 5,169 | 2019, 2020, 2021, 2022, 2023, 2024 | 29 / 0 / 0 | 0.010 ± 0.005 to 0.021 ± 0.008 | 2021-09-12 | 2019-09-30, 2020-10-17, 2021-09-27, 2022-09-19, 2023-10-12, 2024-09-18 | 0.366 to 0.612 | 0.551 to 0.817 |
| B258 | STABLE_NEW | unmapped | 5,415 | 2019, 2020, 2022, 2023, 2024 | 13 / 0 / 0 | 0.016 ± 0.007 to 0.026 ± 0.009 | 2022-07-16 | 2019-09-10, 2020-09-12, 2022-08-25, 2023-07-31, 2024-07-30 | 0.016 to 0.076 | 0.053 to 0.110 |
| B292 | STABLE_NEW | unmapped | 5,490 | 2022, 2023, 2024 | 6 / 2 / 0 | 0.024 ± 0.008 to 0.029 ± 0.009 | 2024-07-30 | 2022-09-04, 2023-09-02, 2024-07-30 | -0.026 to 0.009 | 0.000 to 0.049 |
| B331 | STABLE_NEW | unmapped | 5,716 | 2019, 2022, 2024 | 3 / 0 / 2 | 0.014 ± 0.006 to 0.034 ± 0.010 | 2024-11-05 | 2019-11-14, 2022-06-24, 2024-11-05 | 0.095 to 0.153 | 0.122 to 0.208 |
| B345 | STABLE_NEW | unmapped | 5,295 | 2018, 2020, 2022, 2023, 2024 | 10 / 0 / 1 | 0.027 ± 0.009 to 0.029 ± 0.009 | 2022-07-04 | 2018-09-18, 2020-09-12, 2022-07-04, 2023-09-17, 2024-06-10 | 0.021 to 0.077 | 0.058 to 0.112 |
| B364 | STABLE_NEW | unmapped | 5,318 | 2019, 2020, 2022, 2023, 2024, 2025 | 16 / 0 / 1 | 0.022 ± 0.008 to 0.025 ± 0.008 | 2022-07-04 | 2019-08-21, 2020-08-30, 2022-09-04, 2023-09-02, 2024-07-30, 2025-07-07 | 0.046 to 0.141 | 0.067 to 0.171 |
| B452 | STABLE_NEW | unmapped | 5,569 | 2019, 2022, 2023, 2024 | 12 / 0 / 0 | 0.025 ± 0.008 to 0.026 ± 0.009 | 2023-08-30 | 2019-09-10, 2022-08-25, 2023-09-02, 2024-07-30 | 0.005 to 0.066 | 0.045 to 0.092 |
| B495 | STABLE_NEW | GLO_85.60571_28.40509 | 5,240 | 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 | 125 / 3 / 41 | 0.012 ± 0.006 to 0.017 ± 0.007 | 2018-09-18 | 2016-11-22, 2017-10-15, 2018-11-29, 2019-11-24, 2020-11-01, 2021-11-28, 2022-11-28, 2023-11-03, 2024-11-30, 2025-07-05 | 0.340 to 0.556 | 0.398 to 0.597 |
| B546 | STABLE_NEW | unmapped | 5,243 | 2019, 2020, 2023, 2024 | 13 / 2 / 0 | 0.022 ± 0.008 to 0.022 ± 0.008 | 2023-07-21 | 2019-09-10, 2020-08-30, 2023-08-30, 2024-08-17 | 0.082 to 0.143 | 0.119 to 0.174 |
| B595 | STABLE_NEW | unmapped | 5,513 | 2020, 2023, 2024 | 10 / 0 / 0 | 0.011 ± 0.006 to 0.014 ± 0.006 | 2024-06-10 | 2020-09-14, 2023-09-02, 2024-07-30 | -0.039 to -0.003 | -0.012 to 0.026 |

Evidence scenes (one granule per date; `COPERNICUS/S2_SR_HARMONIZED`), every evidence date of every candidate:
`20161023T045842_20161023T045905_T45RUM`, `20161122T050122_20161122T050230_T45RUM`, `20171015T044751_20171015T045632_T45RUM`, `20171122T050109_20171122T050107_T45RUM`, `20171129T045129_20171129T045923_T45RUM`, `20180918T045649_20180918T050419_T45RUM`, `20181018T045809_20181018T045821_T45RUM`, `20181104T044939_20181104T045006_T45RUM`, `20181107T050009_20181107T050018_T45RUM`, `20181109T045011_20181109T045010_T45RUM`, `20181112T050031_20181112T050030_T45RUM`, `20181127T050129_20181127T050545_T45RUM`, `20181129T045131_20181129T045643_T45RUM`, `20190528T044701_20190528T045422_T45RUM`, `20190612T044709_20190612T045847_T45RUM`, `20190617T044701_20190617T045535_T45RUM`, `20190702T044709_20190702T050011_T45RUM`, `20190727T044701_20190727T045120_T45RUM`, `20190804T045709_20190804T050757_T45RUM`, `20190821T044709_20190821T050004_T45RUM`, `20190908T045701_20190908T045941_T45RUM`, `20190910T044659_20190910T045931_T45RUM`, `20190930T044659_20190930T045742_T45RUM`, `20191013T045729_20191013T051002_T45RUM`, `20191028T045921_20191028T050856_T45RUM`, `20191102T045939_20191102T050003_T45RUM`, `20191112T050029_20191112T050448_T45RUM`, `20191114T045041_20191114T045457_T45RUM`, `20191122T050119_20191122T050647_T45RUM`, `20191124T045121_20191124T045646_T45RUM`, `20200601T044711_20200601T045433_T45RUM`, `20200611T044711_20200611T045538_T45RUM`, `20200808T045659_20200808T050821_T45RUM`, `20200815T044709_20200815T044920_T45RUM`, `20200818T045659_20200818T050858_T45RUM`, `20200830T044711_20200830T045414_T45RUM`, `20200904T044659_20200904T044843_T45RUM`, `20200912T045701_20200912T050054_T45RUM`, `20200914T044659_20200914T045805_T45RUM`, `20201002T045701_20201002T050143_T45RUM`, `20201004T044709_20201004T045926_T45RUM`, `20201007T045659_20201007T050516_T45RUM`, `20201009T044711_20201009T045556_T45RUM`, `20201017T045809_20201017T050850_T45RUM`, `20201024T044849_20201024T050023_T45RUM`, `20201027T045909_20201027T050433_T45RUM`, `20201029T044921_20201029T045910_T45RUM`, `20201101T045941_20201101T045944_T45RUM`, `20201113T045039_20201113T045530_T45RUM`, `20201128T045131_20201128T045134_T45RUM`, `20210621T044659_20210621T045938_T45RUM`, `20210818T045701_20210818T050112_T45RUM`, `20210909T044659_20210909T045141_T45RUM`, `20210912T045649_20210912T050510_T45RUM`, `20210919T044659_20210919T045550_T45RUM`, `20210927T045701_20210927T050254_T45RUM`, `20211007T045701_20211007T050642_T45RUM`, `20211009T044709_20211009T045934_T45RUM`, `20211012T045729_20211012T050732_T45RUM`, `20211014T044751_20211014T045624_T45RUM`, `20211116T050101_20211116T050055_T45RUM`, `20211128T045129_20211128T045610_T45RUM`, `20220505T045701_20220505T050410_T45RUM`, `20220621T044711_20220621T045110_T45RUM`, `20220624T045711_20220624T050947_T45RUM`, `20220704T045711_20220704T050921_T45RUM`, `20220716T044709_20220716T045124_T45RUM`, `20220825T044659_20220825T045922_T45RUM`, `20220904T044659_20220904T045121_T45RUM`, `20220919T044711_20220919T045920_T45RUM`, `20220922T045701_20220922T050524_T45RUM`, `20220927T045659_20220927T050735_T45RUM`, `20220929T044711_20220929T045919_T45RUM`, `20221128T045131_20221128T045133_T45RUM`, `20230609T045701_20230609T050432_T45RUM`, `20230616T044701_20230616T044934_T45RUM`, `20230621T044659_20230621T045100_T45RUM`, `20230716T044701_20230716T045814_T45RUM`, `20230731T044709_20230731T045105_T45RUM`, `20230830T044709_20230830T045941_T45RUM`, `20230902T045659_20230902T050823_T45RUM`, `20230907T045701_20230907T050433_T45RUM`, `20230912T045659_20230912T050507_T45RUM`, `20230914T044701_20230914T044830_T45RUM`, `20230917T045701_20230917T045848_T45RUM`, `20230924T044701_20230924T045232_T45RUM`, `20230927T045701_20230927T050448_T45RUM`, `20230929T044659_20230929T045819_T45RUM`, `20231009T044709_20231009T045202_T45RUM`, `20231012T045729_20231012T051015_T45RUM`, `20231014T044741_20231014T045442_T45RUM`, `20231029T044919_20231029T045728_T45RUM`, `20231103T044941_20231103T050022_T45RUM`, `20231111T050029_20231111T050809_T45RUM`, `20231123T045111_20231123T045114_T45RUM`, `20231126T050121_20231126T050122_T45RUM`, `20240526T044659_20240526T045650_T45RUM`, `20240605T044659_20240605T045159_T45RUM`, `20240608T045659_20240608T051039_T45RUM`, `20240610T044701_20240610T045844_T45RUM`, `20240613T045701_20240613T045931_T45RUM`, `20240615T044659_20240615T045200_T45RUM`, `20240625T044659_20240625T045110_T45RUM`, `20240730T044701_20240730T045454_T45RUM`, `20240817T045659_20240817T050347_T45RUM`, `20240911T045701_20240911T050252_T45RUM`, `20240918T044701_20240918T045039_T45RUM`, `20241105T045909_20241105T050828_T45RUM`, `20241130T050151_20241130T050148_T45RUM`, `20250705T044721_20250705T045941_T45RUM`, `20250707T045241_20250707T045238_T45RUM`

### 17. Reason for the missed EMERGING label (observed)
The lake was not missed as a candidate: it was flagged for review from 2022-05-05. It was never labelled
EMERGING, because the frozen rule `near_glacier_perennial_ice_share` (glacier.minAdjacentShare 0.01) found no
perennial clean ice within 150 m of this debris-covered tongue. No other rule blocked it.

### Interpretation (not observed results)
- **Strongest evidence:** Sachet's screening found water at the Purepu site in 2019, 2020, 2022, 2023 and 2025,
  and flagged it for review years before the flood. Its observed 2025 series shows the rapid June–July expansion
  (111,300 m² on 26 May → 461,095 m² on 28 June).
- **The flag carried no growth signal:** STABLE_NEW says "persistent new water", not growth. The only growth label
  (EMERGING) is unreachable on debris-covered glaciers by construction. That is a design limitation for exactly
  this lake type, supraglacial lakes, which the research rules name as the weakest case.
- **The 2022-05-05 flag may rest on ice:**
  - the observation that completed the third year (2022-05-05) has NDWI 0.162 / p90 0.218, which is
    snow/ice-like under the 30 Sep hypothesis;
  - it follows three ice-covered April dates;
  - Xu et al. report no large lake in 2022.
  - If that observation were not open water, persistence would first be met on 2023-06-01 (2019, 2020, 2023),
    768 days before the impact. This is a counterfactual, not a result.
  - Phase 6b refines this: located with imagery only to 2023-06-01, the 2022 water of the body at the point
    includes an exact, water-like observation (2022-05-02, NDWI 0.381).
- **NDWI hypothesis:** the real lake on 7 July 2025, the day before the flood, has NDWI mean 0.291 / p90 0.347
  (turbid supraglacial water). A cut at 0.30 would have rejected the observation that best documents the
  dangerous lake. This weakens any NDWI threshold near 0.30, and supports keeping NDWI diagnostic only.
- Sachet is screening: none of this is a timing forecast. It complements DHM's in-situ early warning; it does not
  replace it.

### 18. Confirmation
- No discovery rule, configuration, threshold, filter, zone construction, measurement method or classification
  code was changed. The scan ran from a clean `aa4d1a4` worktree, as a dry run (outputs `dryRun: true`; 0
  candidates stored).
- The NDWI diagnostic ran afterwards, read-only, and changed nothing.
- **Reproducible from the recorded evidence:**
  - the frozen classifier on the stored rows reproduces all 624 body labels;
  - the rebuilt evidence outlines reproduce all 402 evidence areas;
  - scripts are in `runs/discovery/purepu-analysis/scripts/`.

## Review pack tool (committed 1 Oct)
`npm run review-pack -- --groups "B195;B115+B401" [--scan <id>] [--out <dir>] [--estimate] [--reuse-images]`
(`src/scripts/reviewPack.ts`; the Earth Engine part is in `src/ee/discovery/reviewChips.ts` and a `thumbnailPng`
wrapper in `earthEngine.service.ts`).
- **What it makes:** a by-eye review pack for discovery candidates. Bodies joined with `+` share a chip. For each
  group it picks:
  - the earliest and latest exact May–November water date (nothing obscured preferred);
  - PNG chips, about 1 km across, in natural (B4/B3/B2) and false colour (B12/B8/B4), from exactly the scan's
    granules, with the date's water outline (the scan's evidence-outline method);
  - Google Maps and Copernicus Browser links, a README and `pack.json` (provenance).
- **Cost:** Earth Engine requests = 1 (outlines) + 1 per chip. `--estimate` prints the count without Earth
  Engine; `--reuse-images` rebuilds the README from an earlier run.
- **Safety:** read-only in Atlas; outputs go to the git-ignored `runs/`; no discovery rule is involved.

## Phase 6b: look-ahead check (Purepu, frozen 0.5.0, `--end 2023-06-02`)
**Question:** Phase 6's first flag date (2022-05-05) came from the stored rows of bodies located with imagery to
July 2025. Is the body at the Purepu point also flagged when the scan locates bodies only from imagery available
by 1 June 2023? Dry run, frozen discovery-scan@0.5.0 from a recreated clean worktree at `aa4d1a4`; no discovery
rule, setting or code changed.

**Runs**
- **Locate-only** (`runs/discovery/purepu-2023-locate.{json,log}`): 18 Earth Engine requests, 3.5 min, nothing
  stored.
  - 23,862 outlines located, 20,724 dropped as steep, 612 merged; 36 removed above the ceiling and 8 as rivers;
    **568 bodies followed**.
  - Body keys (frozen `bodyKeyOf`) matched against the stored bodies: **392 identical, 176 new**.
- **Full scan** `6abe0a00e8375e039ee386aa` (`runs/discovery/purepu-2023-v050.{json,log}`, run record
  `purepu-2023-v050.run.txt`): 686 dates (2016-01-14 → 2023-06-01; 35 skipped as ≥ 95 % cloudy) × 568 bodies
  = 389,648 pairs.
  - **268,912 reused** from the stored rows (exactly as predicted) and 120,736 computed.
  - **1,403 Earth Engine requests** (4 failed attempts retried; estimate 1,392–1,408), 116.8 min, **0 gaps**.
- **NDWI diagnostic** for the body's May–November water observations: 2 requests. **Total: 1,423 requests.**
- **Storage:** Atlas 325.7 → **347.6 MB** of 512 MB (+21.9 MB; estimate +22.1 MB; 176 new bodies); histogram
  files +10 MB. Analysis: `runs/discovery/purepu-analysis/lookahead-report.json`, script `lookahead-report.mts`.
- **Tile result:** 41 candidates flagged for review (1 EMERGING, 40 STABLE_NEW; 10 unmapped).
  - Removed: too_small 415, not_persistent 73, only_frozen 39.

**Observed result**
- **The body at the Purepu point is B75, and the scan itself flags it for review as STABLE_NEW.** It is
  flagged by 2023-06-01 with no look-ahead: the scan located its bodies with imagery to 2023-06-01.
  - Inventory label "in GLO" (the 0.004 km² GLO pond from 2022, 129 m away).
  - Centre 85.64700° E, 28.40204° N; 5,120 m.
  - Footprint 126,558 m², largest located outline 67,723 m², lake zone 273,404 m².
- **First flag date: 2022-05-02** (the frozen rules on the stored rows up to that date): the third year of
  exact May–November water (2019, 2020, 2022).
  - Lead time to the first reported impact (2025-07-07 21:30 UTC): **1,162.7 days (3.18 years)**.
  - Remaining look-ahead: B75 was located with imagery to 2023-06-01, so its footprint may still use outlines
    after 2022-05-02. That is not tested.
- **Not EMERGING:** glacier adjacency fails (perennial ice share 0 vs 0.01). At 2023-06-01 the growth condition
  also fails (run 2019-05-18 → 2023-06-01, 49,315 → 44,407 m², growth −4,908 vs σ 16,279).
- **Years with water, from every May–November water observation of B75** (NDWI is a read-only diagnostic and
  decides nothing):

| Year | Date | Area (m²) | ± (m²) | Exact / lower bound | Counts for the year | NDWI mean | NDWI p90 | Scene |
|---|---|--:|--:|---|---|--:|--:|---|
| 2019 | 2019-05-18 | 49,315 | 11,808 | exact | yes | 0.398 | 0.459 | `20190518T044701_20190518T045535_T45RUM` |
| 2019 | 2019-05-21 | 58,622 | 12,874 | exact | yes | 0.341 | 0.521 | `20190521T045701_20190521T050554_T45RUM` |
| 2019 | 2019-05-23 | 49,958 | 11,885 | exact | yes | 0.400 | 0.458 | `20190523T044709_20190523T044950_T45RUM` |
| 2019 | 2019-05-28 | 50,651 | 11,967 | exact | yes | 0.440 | 0.490 | `20190528T044701_20190528T045422_T45RUM` |
| 2019 | 2019-06-05 | 16,400 | 6,810 | exact | yes | 0.221 | 0.266 | `20190605T045709_20190605T050211_T45RUM` |
| 2020 | 2020-05-22 | 24,355 | 8,298 | exact | yes | 0.375 | 0.486 | `20200522T044711_20200522T045411_T45RUM` |
| 2020 | 2020-05-30 | 45,000 | 11,280 | exact | yes | 0.110 | 0.139 | `20200530T045659_20200530T050634_T45RUM` |
| 2020 | 2020-06-11 | 47,700 | 11,613 | exact | yes | 0.401 | 0.446 | `20200611T044711_20200611T045538_T45RUM` |
| 2020 | 2020-06-14 | 54,172 | 12,376 | lower bound | no | 0.163 | 0.263 | `20200614T045701_20200614T050923_T45RUM` |
| 2022 | 2022-05-02 | 84,803 | 15,485 | exact | yes | 0.381 | 0.436 | `20220502T044711_20220502T045548_T45RUM` |
| 2022 | 2022-05-05 | 85,958 | 15,590 | exact | yes | 0.184 | 0.235 | `20220505T045701_20220505T050410_T45RUM` |
| 2022 | 2022-05-07 | 52,300 | 12,160 | lower bound | no | 0.328 | 0.399 | `20220507T044659_20220507T045336_T45RUM` |
| 2022 | 2022-05-12 | 65,751 | 13,635 | exact | yes | 0.287 | 0.313 | `20220512T044701_20220512T044703_T45RUM` |
| 2022 | 2022-05-15 | 59,500 | 12,970 | exact | yes | 0.131 | 0.193 | `20220515T045701_20220515T050939_T45RUM` |
| 2023 | 2023-06-01 | 44,407 | 11,205 | exact | yes | 0.401 | 0.557 | `20230601T044659_20230601T045722_T45RUM` |

- Winter (ice-covered extent, not open water, decides nothing): 2022-04-02 31,551 ± 9,445; 04-05 40,103 ± 10,648;
  04-07 44,002 ± 11,154; 04-12 58,058 ± 12,812; 04-25 77,013 ± 14,756 m² (all exact).
- Other dates (686 in total): not separable 236, obscured 189, frozen 130, partly frozen 111.
- Evidence selected by the scan (the last exact date of each year): 2019-06-05, 2020-06-11, 2022-05-15 and
  2023-06-01.

**B75 (cutoff 2023-06-02) compared with B15 (cutoff 2025-07-08)**

| | B75 (2023 cutoff) | B15 (2025 cutoff) |
|---|---|---|
| Footprint / lake zone | 126,558 / 273,404 m² | 692,400 / 1,072,837 m² |
| Label (scan) | STABLE_NEW | STABLE_NEW |
| First flag (rows) | **2022-05-02** | 2022-05-05 |
| Lead time to first impact | 1,162.7 days | 1,159.7 days |
| Years with exact May–Nov water up to 2023-06-01 | 2019, 2020, 2022, 2023 | 2019, 2020, 2022, 2023 |
| Exact May–Nov water observations up to 2023-06-01 | 13 | 5 |
| 2022-05-02 | exact, 84,803 ± 15,485 m², NDWI 0.381 | lower bound (34 % obscured), 109,312 m² |
| 2022-05-05 | exact, 85,958 m², NDWI 0.184 | exact, 155,649 m², NDWI 0.162 |
| EMERGING blocked by | glacier adjacency (and growth at 2023-06-01) | glacier adjacency only |

**Interpretation (not observed results)**
- **The look-ahead caveat does not change the answer:** with bodies located only from imagery available on
  1 June 2023, the lake site is flagged for review by then. The first flag date moves by three days, to
  2022-05-02.
- **The smaller footprint and lake zone give more exact decisions** (13 vs 5 through 2023-06-01), the same
  zone-size effect seen in 0.4.0. B15's larger footprint spans the later 2023–2025 lake extent.
- **NDWI, read-only:** every year of B75 has at least one exact observation with an NDWI mean ≥ 0.37:
  - 2019: 0.341–0.440 on four dates;
  - 2020: 0.375 and 0.401;
  - 2022: 0.381 on 05-02;
  - 2023: 0.401.
  - 2019, 2020 and 2022 also have ice-like dates (0.110–0.221), and the scan's chosen evidence dates for 2019
    and 2022 are two of those.
  - So the 2022 flag is not resting only on an ice-like observation in this geometry.
- **As in Phase 6, the flag signals persistence, not growth.** Sachet is screening and makes no timing forecast.

## 2 Oct 2026: Windows laptop, working rules, fact check, test fix
Newest section. It is at the end so the line numbers `docs/pitch-numbers.md` cites stay valid.
- **Working rules:** `CLAUDE.md` now has "Working rules for the remaining phases" (14 rules).
- **Windows laptop:** work moved from the Mac to a Windows laptop on 1 Oct. `runs/`, `data/` and `backups/` are at the repo root; the five backups with a SHA-256 recorded above match.
- **Setup check (1 Oct):** typecheck passes; Earth Engine connects; Atlas holds 347.6 MB of 512 MB but connects from this laptop only when the router's DNS is bypassed (it does not answer the TXT lookup a `mongodb+srv://` string needs); the viewer cannot be served or built until Node 22.13.0 is upgraded (Angular CLI 22 needs 22.22.3 or 24.15.0).
- **Fact check (2 Oct; Atlas, read-only: find, aggregate and count through the driver, no models, no validator or index changes):**
  - Lakes by the inventory's `country` field: 21 Nepal, 25 China, 1 India (GL080387E30445N). By basin: Koshi 42, Gandaki 3, Karnali 2. 10 have a common name (`config/lake-names.json`).
  - Records under s2-mndwi-otsu@1.2.0: 37,005 (one record per scene/date, gaps included). 5,471 carry an area (3,614 exact, 1,857 lower bounds), each with exactly one polygon in `measurement_geometries`. Without an area: 15,447 outside May–November (not attempted); 14,269 no clear observation (cloud 11,162; tile at least 95 % cloudy 1,650; lake ice 1,402; terrain shadow 50; no data 5); 1,818 failed (not separable 1,687; not covered 131). The record marked invalid has no area.
  - First area 2015-10-02 (GL082673E29802N, `20151002T050646_20151002T051841_T44RPT`); last area 2026-09-21 (GL085494E28508N, `20260921T045701_20260921T050555_T45RUM`); last record of any kind 2026-09-24. Areas per year: 2015 2, 2016 119, 2017 159, 2018 277 (557 before 2019), 2019 590, 2020 632, 2021 586, 2022 709, 2023 769, 2024 722, 2025 671, 2026 235.
  - Discovery scan windows start on 2016-01-01, and images from before 2017 exist in both tiles: 8 of the 633 dates used in the Imja tile (T86.75E27.75N) and 14 of the 980 in the Purepu tile (T85.50E28.25N), the earliest on 2016-01-14. Dates per year, Imja tile: 2016 8, 2017 18, 2018 25, then 71 to 87 a year (2026: 64). Purepu tile: 2016 14, 2017 23, 2018 41, then 134 to 139 a year (2025: 78).
  - 261 December–April records were attempted on 24 Sep before the season rule (257 at Imja Tsho); 90 carry an area. They stay stored.
  - Imagery: `COPERNICUS/S2_SR_HARMONIZED` (`S2_COLLECTION`, `apps/api/src/ee/s2/params.ts`).
- **`docs/pitch-numbers.md` corrected (2 Oct):**
  - 1.1 gives the country split and drops "named"; 1.2 leads with the 5,471 measured areas; 1.3 says how many pre-2017 dates the scan windows hold; new 1.4 gives the span of the stored areas; 2.1 and 2.2 carry their 95 % intervals.
  - 5.1 now reads "a scan limited to imagery available by June 2023 marks the lake STABLE_NEW from 2 May 2022"; hindsight is "reduced", not "removed". 5.4 states per body why EMERGING did not fire (B15: glacier adjacency only; B75: adjacency and growth).
  - New 5.2b, the conservative lead time: from the look-ahead's last scene (2023-06-01 04:47 UTC, line 1339) to the first reported impact (2025-07-07 21:30 UTC, line 986) is 767.7 days (2.10 years).
  - 6.1 says 33 days, not six weeks; 6.3 is retitled as a lower bound below the published range; every quoted area carries its ±.
  - Section 8 adds ± in pitches and says spoken figures use whole pitches; section 9 adds "AI", "dangerous lakes", "at risk", "will flood", "Nepal's 47 lakes" and the 37,005 wording; the section 10 Purepu sentence matches 5.1.
- **Windows test fix (test plumbing only):** `npm test` runs from cmd.exe and from sh. The script calls `node --experimental-vm-modules` on jest directly, which relies on jest being in the root `node_modules`. `test/helpers/db.ts` uses `MONGOMS_SYSTEM_BINARY` if set, else the Homebrew `mongod` if it exists, else the binary mongodb-memory-server downloads at install. 25 suites, 259 tests pass on Windows; not re-run on the Mac.
- **Roadmap:** `docs/roadmap.md` replaces `docs/Sachet remaining phases and Claude Code prompts.md`, which was removed.
- **Open item:** the lake-page limits box (`apps/web/src/app/lake-detail/limits-box.ts:43`) says "December to April is not measured", which is not exact for lakes with pre-rule winter records (e.g. Tsho Rolpa, January 2023). Fix in the Phase 5 audit.

## Phase 2: story pages (started 2 Oct 2026)
Newest section. It is at the end so the line numbers `docs/pitch-numbers.md` cites stay valid.

**To resume:** `Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Continue Phase 2 from the last completed STOP.`

### Setup on the Windows laptop (2 Oct)
- **Node:** `node -v` still gives 22.13.0, because fnm's default comes first on `PATH`. Node 24.21.0 is installed under fnm (24.19.0 in `C:\Program Files\nodejs`). Maintainer decision: run every Node command per process as `fnm exec --using=24.21.0 cmd /c "<command>"`. The form `fnm exec … npm …` fails on Windows ("program not found"). Angular CLI 22.2.0 accepts 24.21.0.
- **Atlas:** per-process public DNS. A preload file outside the repo calls `dns.setServers(['8.8.8.8','1.1.1.1'])` and is passed as `NODE_OPTIONS=--import=file:///…`. `.env` and Windows settings are unchanged.
- **Ports:** 3000 is held by another process on this laptop. API on `PORT=3099`, viewer with `API_PORT=3099`.
- **`docs/roadmap.md` line 19:** the sentence about "five fixes" was already removed in `f4d2899`; nothing to delete.

### STOP 1 (approved 2 Oct)
Two pages: the Purepu case study (`/purepu`) and a landing page (`/`). Approved decisions:
- The landing page takes `/`; the Overview moves to `/overview`.
- River lines on the Purepu map come from OpenStreetMap (Overpass API, fetched once, saved as GeoJSON): every `waterway=river` line in the frame, drawn as mapped, none selected, joined or extended.
- The "after the event" chip is an image only (no outline, no area): the first Sentinel-2 date from 9 July 2025 with at least 90 % of the frame clear by Cloud Score+ (`cs_cdf` ≥ 0.6). Both scans end on 7 July 2025, so no Sachet measurement exists after it.
- The landing page's three facts: Imja validation, the all-47 GLO comparison, discovery recall, each word for word from `docs/pitch-numbers.md`.
- One phone breakpoint in the app shell (below 800 px the sidebar becomes a top bar).
- Chips are PNG files in `apps/web/public/story/chips/`, rendered once; neither page calls Earth Engine when it loads.

**Chips (11 files).** Purepu frame 2.0 km × 2.0 km centred on 85.6448° E, 28.4050° N; Imja frame 4.0 km × 2.0 km.

| # | Date | Source | Area (m²) |
|---|---|---|---|
| 1 | 2019-05-18 | look-ahead scan `6abe0a00e8375e039ee386aa`, body B75 | 49,315 ± 11,808 |
| 2 | 2020-05-22 | look-ahead, B75 | 24,355 ± 8,298 |
| 3 | 2022-05-02 | look-ahead, B75 (the flag date) | 84,803 ± 15,485 |
| 4 | 2023-06-01 | look-ahead, B75 (the cut-off) | 44,407 ± 11,205 |
| 5 | 2023-07-16 | full scan `6abdff958131eaeaa9da9dc4`, body B15 | 339,273 ± 30,972 |
| 6 | 2025-05-26 | full scan, B15 | 111,300 ± 17,740 |
| 7 | 2025-06-28 | full scan, B15 | 461,095 ± 36,107 |
| 8 | 2025-07-07 | full scan, B15 (shown as "at least") | 451,029 ± 35,711 |
| 9 | first clear date from 2025-07-09 | image only | none |
| 10 | 2019-10-10 | Imja Tsho, measurement `6ab4d4a980ed811c4b5a445e` | 1,520,200 ± 90,800 |
| 11 | 2025-09-05 | Imja Tsho, measurement `6ab4d81a80ed811c4b5a45d6` | 1,911,500 ± 140,000 |

- **Selection rules:** look-ahead chips are the first exact May–November water observation of each year (the third year's is the flag date, 2 May 2022). Full-scan chips are the four dates already in `docs/pitch-numbers.md`. Imja chips are the first and the last exact May–November areas whose stored cloud fraction and masked fractions are all 0.000 (six records qualify).
- **Keeping the scans apart:** the look-ahead chips sit before a line drawn at the end of 1 June 2023 ("The look-ahead test used only images before this line."); the full-scan chips sit after it, each captioned "Measured later, in the full record." The only flag date on the page is 2 May 2022.
- **Gaps shown as gaps:** no open-water observation in 2021 (look-ahead body) or 2024 (full-scan body).
- **Atlas check (read-only, 2 Oct):** the eight Purepu areas equal the two scan records; 47 lakes (21 Nepal, 25 China, 1 India); 347.6 MB.
- **Estimate:** 14 Earth Engine requests (1 outlines, 1 product IDs, 1 date listing, 11 thumbnails), 1 Overpass request, under 10 minutes, no Atlas growth, about 1.5 MB of chips.
- The approved wording is now in the pages themselves (`apps/web/src/app/landing/landing.html`, `apps/web/src/app/purepu/purepu.html`).

### STOP 2 (2 Oct): built, checked, waiting for approval. Nothing is committed.
**What exists**
- **Chip renderer:** `npm run story-chips` in `apps/api` (`src/scripts/renderStoryChips.ts`; Earth Engine part in `src/ee/storyChips.ts`; chip list, frames, stretch and colours in `config/story-chips.json`). Atlas reads only (a plain connection: no collection, validator or index command). `--estimate` prints the request count without Earth Engine; `--look` makes test renders outside the repo. No frozen code was edited.
- **Saved files** (`apps/web/public/story/`): `chips/*.png` (11 files, 1,602,019 bytes), `manifest.json` (9,801 bytes: every chip's scan or measurement, scenes, product IDs, area, ±, frame, stretch, SHA-256), `purepu-rivers.geojson` (38,721 bytes). 1.57 MiB in all.
- **Pages:** the landing page at `/` (`apps/web/src/app/landing/`), the Purepu case study at `/purepu` (`apps/web/src/app/purepu/`), shared pieces in `apps/web/src/app/story/` (chip card, before/after slider, place map, manifest loader). The Overview is now at `/overview`. The navigation has Home and Purepu case study; below 800 px the sidebar becomes a top bar with a Menu button. `overview-map.ts` gained a `plain` input (one neutral marker, no status) for the landing map.
- **Shared type:** `packages/shared/src/story.ts` (the manifest).
- **Test:** `apps/api/test/story-chips.test.ts` (25 tests): every chip's date, scene, m², km² and whole pitches are in `docs/pitch-numbers.md` section 12; each file matches its SHA-256; look-ahead chips end on 1 June 2023 and full-scan chips start after it; 2022-05-05 is not a chip.
- **`docs/pitch-numbers.md` section 12** lists every chip, the selection rules, the gap years, the map facts and the sources.

**Earth Engine and other requests**
- Final render: **14 requests, as estimated** (1 outlines, 1 date listing, 1 product IDs, 11 thumbnails), no retries. Before it, 8 look-only test renders (3 for outline contrast, 3 Purepu stretches, 2 Imja stretches): **22 in total**, against a stop limit of 30. Nothing was written to Atlas (347.6 MB).
- Every Purepu outline's pixel count is 0.0–0.2 % above the stored water count (the expected direction). Every granule's product ID equals the one the stored record was computed from.
- Overpass API: 7 requests instead of 1. Four were answered HTTP 504 by the public instance; the fetch is now two small queries with a retry.

**What changed from the STOP 1 proposal**
- **Stretch.** The proposal said "the review pack's stretch" (0–3000, gamma 1.2). At that stretch the Purepu water saturates to white and cannot be told from snow or cloud. Chosen by eye from the test renders (kept in `runs/phase2-screenshots/stretch-test/`, git-ignored): 0–8000 with gamma 1.6 for the Purepu frame, 0–5000 with gamma 1.4 for the Imja frame. A display setting; no measurement uses it.
- **After-event image:** 22 August 2025 (`20250822T045659_20250822T050810_T45RUM`), the first granule from 9 July 2025 with at least 90 % of the frame clear (99.0 %); the 22 granules before it were 0.0–82.7 % clear.
- **River lines stop 19.2 km short of the lake site.** OpenStreetMap maps no `waterway=river` between the glacier and the Lende Khola, so the approved rule (rivers only, as mapped) draws no line at the lake. The page says so. Drawing `waterway=stream` lines too would need one more Overpass request and the maintainer's OK.
- **Rasuwagadhi marker:** OpenStreetMap node 992955542 ("Rasuwa Gadhi"), 41 m from the coordinate at line 1001.
- **Dev proxy** (`apps/web/proxy.conf.mjs`): a fresh connection per proxied request. With kept-alive connections 2 of 24 requests through `ng serve` got no answer (the page then waited for ever); with the change, 0 of 36. The landing map also gives up after 20 s, tries once more, and then shows an error with Retry. One 20 s wait was still seen once in about 40 browser loads of the landing page after the change; cause not found.
- **Chip-card wording:** the after-event card adds "This is the first clear image of the site after the lake drained."; the map caption adds the river names and the 19 km sentence.

**What the chips show, by eye (nothing was changed because of it)**
- 16 July 2023 (0.339 km²): the surface inside the outline is dark and sharply bounded, like the water of 26 May and 7 July 2025, and unlike the pale drained bed of 22 August 2025. Natural colour cannot rule out a wet bed just after drainage. Xu et al. place the 2023 drainage on 12–15 July; the difference stays unresolved and the page says so.
- 28 June 2025: the water is very bright (milky); 26 May and 7 July 2025 are dark. 7 July is hazy.
- 2 May 2022 (the flag date): cloud covers the left half of the frame; the outlined water is clear of it.

**Checks**
- `npm run typecheck` passes; `npm test`: 26 suites, 284 tests pass; `ng build` has no warnings (Node 24.21.0, after `npm ci` with the cached mongod kept).
- Screenshots in `runs/phase2-screenshots/` (git-ignored): both pages at 1440, 1280 and 390 px, full page, each with `horizontalOverflow=0px`; `/overview` and `/lakes` at 1440.
- In headless Chrome both pages request only `localhost`, Google Fonts and the EOX basemap: no Earth Engine host. The slider answers the arrow keys; a lake marker opens `/lakes/<id>`. The lake page itself was not opened with imagery, to avoid Earth Engine tile requests.
- The words of working rule 6 appear on the two pages only inside the Purepu sentence quoted from `docs/pitch-numbers.md` section 10 ("forecast", "prediction", in a negation), and in the publisher's name HI-RISK.

**Running it on this laptop**
```
fnm exec --using=24.21.0 cmd /c "npm run build -w @sachet/shared"
cd apps\api && fnm exec --using=24.21.0 cmd /c "set PORT=3099&& set NODE_OPTIONS=--import=file:///<path>/dns-public.mjs&& npm run dev"
cd apps\web && fnm exec --using=24.21.0 cmd /c "set API_PORT=3099&& npx ng serve --port 4200"
$env:CHROME='C:\Program Files\Google\Chrome\Application\chrome.exe'; $env:FULL_PAGE='1'
fnm exec --using=24.21.0 node scripts/dev/screenshot.mjs runs/phase2-screenshots "/purepu|1440|900|purepu-1440.png|90000"
```
`dns-public.mjs` is a two-line file outside the repo: `import dns from 'node:dns'; dns.setServers(['8.8.8.8','1.1.1.1']);`

### After STOP 2 (2 Oct): approved with changes, committed as "Phase 2: story pages"
- **Rivers:** the map stays as it is (rivers only; no stream lines).
- **Chip 5 is now 26 June 2023, not 16 July 2023** (maintainer decision). 297,973 ± 29,026 m² (line 1109), scene `20230626T044701_20230626T045632_T45RUM`, shown as 0.298 ± 0.029 km², about 42 pitches. It is before the published 2023 drainage (12–15 July, line 992). The chip table under STOP 1 above shows the earlier choice.
  - Rendered with exactly the 2 approved Earth Engine requests (`npm run story-chips -- --only purepu-2023-06-26 --max-requests 2`): outline 2,984 px against 2,979.73 stored (+0.1 %); the product ID equals the stored one. Phase 2 used 24 Earth Engine requests in all (14 final render, 8 test renders, 2 for this chip).
  - The 16 July 2023 area (0.339 km²) is on neither page. `docs/pitch-numbers.md` 7.1 keeps the number with a caveat: it may include a wet bed after drainage and is not safe to quote as the 2023 peak. The Purepu page says in words that the record still marks water on 16 July 2023 and shows no area for it. A test fails if 0.339 returns to either page.
- **Stretch accepted.** Both pages carry: "Image brightness is adjusted per site for visibility and is not comparable between the Purepu and Imja images."
- **OpenStreetMap credit:** "© OpenStreetMap contributors" is in the map's own credit strip and in a line under the map (river lines and the Rasuwagadhi marker).
- **Renderer:** `--only` now merges the named chips into the existing manifest (a chip no longer in the config is dropped with its file); `--max-requests` is a hard limit; the outlines and the product-ID check travel in one request (`evaluateTogether` in `src/ee/storyChips.ts`, which uses the scan's own functions unchanged). Each chip carries `renderedAt`.
- **Saved files now:** 11 chips, 1,607,253 bytes; `apps/web/public/story/` 1,656,257 bytes (1.58 MiB).
- **Checks:** `npm run typecheck` passes; `npm test`: 26 suites, 285 tests; `ng build` without warnings; both pages at 1440, 1280 and 390 px with `horizontalOverflow=0px`.
- **Roadmap:** the maintainer's new `docs/roadmap.md` (Phase 4 as flow-path screening only, Sentinel-1 moved to extras as E7) was not on disk when this was committed: the file was unchanged since the last commit. It is not part of the Phase 2 commit.

### Open item: must be fixed before the demo
- **The landing map waited 20 s on about 1 in 40 loads; cause unknown; possibly the per-process DNS workaround.** Retest after switching to the standard (non-SRV) Atlas connection string.
  - Seen once after the dev-proxy change, in about 40 browser loads of `/`. The page recovered through its own retry; without the retry it would have stayed in its loading state.
  - Ruled out so far: the dev proxy's kept-alive connections (fixed: 2 of 24 requests lost before, 0 of 36 after); the API itself on the tested paths (30 of 30 direct requests answered; the Overview summary recomputed in 0.6–0.9 s in 6 tries after its 30 s cache expired).
  - For the retest: Node's `dns.setServers` changes only the SRV and TXT lookups. The host lookups for new Atlas connections still go through the system resolver (the router) with or without the workaround, so a slow router answer stays possible either way.

**Next:** Phase 3 (review system). The landing page has no "Limits and coverage" link until Phase 3 builds that page.

## Phase 3: review system (started 2 Oct 2026)
Newest section. It is at the end so the line numbers `docs/pitch-numbers.md` cites stay valid.

**To resume:** `Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Continue Phase 3 from the last completed STOP.`

### STOP 1 (2 Oct): proposal made, waiting for approval. Nothing run, nothing built, nothing committed.
Earth Engine: 0 requests. Atlas: read only (347.6 MB). The setup of this laptop is unchanged (Node 24.21.0 per process through fnm, public DNS per process, API on 3099).

**Findings that change the brief (all read-only, from the code, Atlas and the run reports)**
- **The rerun would not put 40 candidates in the review queue as the code stands.**
  - The scan drops a body as a registry lake only if a located outline touches the lake's outline (`discovery.service.ts:319`, the 0.4.0 rule). `ingestDetection` (`candidate.service.ts:60`) still tests the lake's monitored region (outline plus at least 1 km) and returns `registry_lake` without creating a candidate.
  - Stored footprints against the 47 monitored regions (Atlas, 2 Oct): wholly inside: B44 (GL086925E27898N), B62 and B169 (GL086917E27832N), B96 (GL086928E27850N). Partly inside: B28 (0.218 of the footprint), B32 (0.642), B33 (0.616), B46 (0.719), B123 (0.020). All nine are `in_glo_not_registry`.
  - `ingestDetection` also appends a detection to any PENDING candidate whose outline it intersects (`candidate.service.ts:80`), and the scan then overwrites that candidate's `discovery` block with the last body's. Footprints that touch: B52+B153 (1,420 m², two different GLO lakes), B115+B401 (1,426 m², two of the five unmapped), B104+B105 (touching).
  - Result as coded: 40 in the scan record, between 28 and 36 documents in `candidates`.
- **One failed detection stops the scan** (`discovery.service.ts:463-472` has no error handling): the record gets `error`, `candidates` stays empty, and candidates already written remain. No discovery outline has been stored in the 2dsphere-indexed `candidates.geometry` before.
- **No by-eye review of the 5 unmapped candidates is recorded** (line 716 says "not done"). Only the review pack and the spectral diagnostic are dated (30 Sep). Chip remarks exist for B115/B401 (lines 852–853) and B206 (892–893), none for B195 and B416. Asked the maintainer for the review date and for the by-eye findings on B195 and B416.
- **No standard error of a trend is stored anywhere.** The growth rules store a Theil–Sen slope and a 95 % interval from resampling whole years.
- **NDWI for candidates** exists only in `runs/discovery/spectral-diagnostic/spectral.json` (16 of the 40 candidates, 2 dates each). `flags.indexDisagreement` on candidate observations is hard-coded `false` (`discovery.service.ts:526`) and must not be shown. Registry measurements store a real NDWI cross-check.
- **Glacier contact is not stored for registry lakes** (the inventory has `source`, `sourceFeatureId`, `sourceDate`, `loadedAt`, `loadRunId` only).
- **24 of 47 lakes have no rate under growth-rules 1.4.0** (2021–2025, at least 4 qualifying years); 14 is the GLO comparison over 2017–2024.
- **Flag ids are not stable:** `runGrowthAnalysis` deletes and re-inserts open flags, so a flag review must be keyed by content (lake, type, rule set, period).
- **All five write routes are open today:** `POST /api/lakes/:lakeId/measurements` (calls Earth Engine), the two candidate routes, the two lineage routes.
- `docs/roadmap.md` on disk is still the old text (no E7).

**Proposed decisions (waiting for approval)**
- D1: a discovery-scan detection is a registry lake only by the outline rule (`findRegistryLakesTouchingOutline`).
- D2: one queue entry per scan body; two bodies of one scan are never joined; a later scan still joins by overlap.
- D3: an outline MongoDB rejects comes back from `ingestDetection` as an outcome (recorded with the candidate's outcomes), not as a failure.
- D1–D3 all live inside `ingestDetection` (`candidate.service.ts`), with tests: a scan's detection is known by its stored method name, its body by the scan and body ids it carries. No frozen file is edited. On 2 Oct the five frozen discovery files on this laptop match the SHA-256 values in `runs/discovery/purepu-2023-v050.run.txt`; check them again after the change.
- D4: "slope against its standard error" is read from the stored 95 % interval.
- D5: candidate cards use the growth-rules calculation on the scan's stored area series, for display only.
- D6: the 30 Sep diagnostic's NDWI values are loaded into Atlas; the other 24 candidates read "not measured". (Measuring all 295 queued observations: about 20 Earth Engine requests, not proposed.)
- D7: lake cards say "not assessed" for glacier contact. (The scan's visible-ice test for the 47 lakes: 23 tiles, about 46 requests, not proposed.)
- D8: two new provisional thresholds: large from 0.1 km²; separability met from half of the clear dates.
- D9: a large water body whose growth cannot be assessed gets Medium review priority.
- D10: review actions also apply to lake flags.

**A, as proposed**
- Pre-check: `npm run scan-tile -- --lake GL086925E27898N --locate-only --end 2026-09-29 --out ../../runs/discovery/imja-queue-locate.json` (25 requests, no data stored), then a read-only comparison of its body keys and of the catalog inputs with the stored ones (2 requests): about 7 min in all.
- Scan: `npm run scan-tile -- --lake GL086925E27898N --end 2026-09-29 --out ../../runs/discovery/imja-v050-queue.json`, detached, log `runs/discovery/imja-v050-queue.log`. If every stored row is reused: 36 requests (1 dates, 1 inputs, 22 locating, 1 GLO elevations, 1 glacier context, 10 evidence outlines for 295 observations), 15–20 min. Each date whose inputs changed adds 2 requests.
- Go rule: all 514 body keys match and at most 10 dates need recomputing; otherwise stop and report. One changed body shape would mean up to 1,266 further requests.
- Atlas growth: candidates 2–4 MB, scan record about 0.8 MB, notes and diagnostic values under 0.1 MB: about 352 MB after A.
- Check: a new read-only `npm run queue-check` joins the new scan record to `runs/discovery/reclass-v050.json` by body key (type, inventory, water counts, years, first and last water date, evidence dates) and lists each body's queue entry. Expected differences: inventory is recomputed from the latest evidence outline; the largest area is the May–November maximum (7 bodies).
- Review notes: 5 records in a new append-only `reviews` collection, written only after the maintainer gives the review date.

**Tier rules, as proposed** (`review-tiers 0.1.0`, provisional)
- Measurement confidence, four checks:
  - M1: exact May–November areas in at least 3 years, at least 3 in each.
  - M2: a rate can be computed by the growth rules and is resolved (95 % interval excludes zero, or half-width at most the larger of 0.01 km²/yr and 2 % of the area per year).
  - M3: fewer than half of the areas are lower bounds.
  - M4: water and land separated on at least half of the clear dates tried.
  - High: all four. Low: M1 not met, or fewer than two of M2–M4. Medium: the rest. The NDWI check is shown and never counted.
- Review priority, four inputs: growth (significant / not significant / cannot be assessed), size (large from 0.1 km², median exact area of the most recent year with exact areas), glacier contact (candidates only), own same-season history (the growth rules' jump comparison on the latest exact usable area).
  - High: growth significant and (large, or visible ice, or above its own history). Medium: growth significant alone; or above its own history; or large with visible ice; or large with growth that cannot be assessed. Low: the rest.
- Read-only run on 2 Oct: lakes, confidence 17 High / 19 Medium / 11 Low and priority 4 / 18 / 25; the 40 candidates of the report, confidence 8 / 8 / 24 and priority 2 / 4 / 34. Imja Tsho is High on both; all five unmapped candidates are Low on both.

**Read-only mode, as proposed**
- Variable `REVIEW_PASSWORD` in `apps/api/.env` (at least 8 characters; the maintainer sets it). Unset: every review action is refused.
- One guard in front of the API for every request that is not a read; the viewer keeps the password in memory only.

**Next:** the maintainer's approval of STOP 1 and the answers to the two questions. Then the queue-entry fix with tests, the pre-check, the scan, and STOP 2.

### STOP 1 approved (2 Oct), with additions
- **D1–D10 as recommended.**
- **Wording:** cards and the coverage page say "no growth rate under the 2021–2025 rule" wherever the 24 appears; section 13 of `docs/pitch-numbers.md` must explain why that differs from the GLO comparison's 14 (2017–2024).
- **D9 reason text:** "large lake; growth can't be assessed from the available clear images".
- **Review notes (the maintainer's second message replaces the first):** reviewer "Kushal", review date 2026-10-02. Each note keeps the spectral finding (30 Sep 2026) and adds the maintainer's by-eye finding, saying which is which. Dictated by-eye wording:
  - all five: "By eye (false colour, B12/B8/B4): no lake inside the outline; the surface inside it does not look like open water, more like snow or ice."
  - B206 also: "In false colour, a small dark navy-blue water body is visible nearby, at about 27.820703, 86.910345, outside the candidate's outline. It looks like open water, unlike the surface inside the outline."
  - B416 also: "In false colour, a dark navy-blue lake is visible nearby, at about 27.975455, 86.736954, outside the candidate's outline. It looks like open water, unlike the surface inside the outline."
  - **The five notes are shown at STOP 2 and written only after the maintainer's OK.**
- **Also asked for at STOP 2:** a read-only trace (no Earth Engine) of the two nearby lakes: nearest GLO lake (id, area, distance), whether it is a registry lake, the nearest Imja scan body, whether it is among the 33 re-found or the 13 missed (with the reason), and the shortest outline-to-outline distance to the candidate.
- **`REVIEW_PASSWORD` is not set yet** (every action refused; fine). Tests and unlocked screenshots use a throwaway password for that one process. Tell the maintainer at STOP 3 how to set it.
- **`docs/roadmap.md`:** left out of this phase; not to be committed.
- **Laptop:** no power or sleep setting is changed. The pre-check and the scan are kept awake from their own process (`SetThreadExecutionState`), which ends when the run ends. The maintainer keeps the charger in.

### Step 1 done (2 Oct): queue-entry fix, reviews, queue-check. Not committed.
- **`ingestDetection` (`apps/api/src/services/candidate.service.ts`), D1–D3:**
  - a detection whose stored method name is `discovery-scan` is tested against registry lakes by OUTLINE (`findRegistryLakesTouchingOutline`); any other source keeps the monitored-region rule;
  - a scan detection joins the PENDING candidate that already holds an observation with the same `method.params.scanId` and `bodyId`; otherwise a PENDING candidate that overlaps it and holds no observation of that scan (an earlier scan's entry); otherwise a new candidate. Two bodies of one scan are never joined;
  - a polygon MongoDB refuses (code 16755 on a 2dsphere write, or BadValue "Loop is not valid" on a `$geoIntersects` query) returns `{ outcome: 'rejected', error }` and logs one line; nothing is stored for it.
  - Known limit: a later scan's detection that overlaps two earlier entries joins the older one.
  - Seen in the tests: MongoDB does not treat two outlines that only share an edge as overlapping, so of the three pairs named at STOP 1 only the two with a real overlap (B52+B153, B115+B401) would certainly have been joined.
- **New collections** (created empty by `ensureCollections`): `reviews` (append-only; `apps/api/src/models/review.model.ts`: every update and delete through the model throws) and `candidate_diagnostics` (`candidateDiagnostic.model.ts`: diagnostic values loaded from a run report, keyed by body geometry key).
- **New code:** `packages/shared/src/review.ts`; `apps/api/src/services/review.service.ts` (`addReview`, `listReviews`); `apps/api/src/services/queueCheck.ts` (pure comparisons); scripts `npm run queue-check`, `npm run review-note`, `npm run load-diagnostics` (`apps/api/src/scripts/`).
- **Tests:** `ingest-scan.test.ts`, `review.test.ts`, `queue-check.test.ts`. `npm run typecheck` passes; `npm test`: 29 suites, 311 tests pass. Run the tests through `npm test` on this laptop: jest started directly with `node` from `apps/api` does not find the cached mongod and downloads it again (118 MB).
- **Frozen files:** the five discovery files still match the SHA-256 values in `runs/discovery/purepu-2023-v050.run.txt`.
- **Checked offline before any Earth Engine request:**
  - the 32 real evidence outlines in `runs/discovery/spectral-diagnostic/spectral.json` are all accepted by a local MongoDB 8.2.6 (2dsphere insert and `$geoIntersects`); Earth Engine returns diagonal joins as separate polygons sharing a vertex, not as one self-touching ring;
  - this laptop reproduces the Mac's body geometry: for all 514 stored Imja bodies the zone recomputed here from the stored footprint is identical and gives the same key; for the 82 one-polygon bodies of `runs/discovery/locate-pilot.json` the footprint recomputed here is identical.

**Next:** the pre-check (locate-only run, then `queue-check --precheck`), the scan under the go rule, `queue-check --scan`, the five note drafts (dry run), the trace of the two nearby lakes, STOP 2.

### STOP 2 (2 Oct): the 40 Imja candidates are in the review queue. Notes drafted, not written. Waiting for the maintainer's OK. Nothing committed.
**Result**
- **New scan record `6abf186c8d08c0caa9a555e5`** (tile `T86.75E27.75N`, discovery-scan 0.5.0, period 2016-01-01 to 2026-09-29, not a dry run), output `runs/discovery/imja-v050-queue.json`, log `runs/discovery/imja-v050-queue.log`.
- **Count and labels equal `runs/discovery/reclass-v050.json` exactly:** 40 candidates, all STABLE_NEW, 35 `in_glo_not_registry`, 5 `not_in_glo_or_registry`. Joined by body key, 0 of 40 bodies differ in any compared field (type, inventory, every summary count, years with water, first and last water date, the latest run, evidence dates). Removed bodies also equal the report: in_registry 7, above_ceiling 15, river 17, too_small 392, not_persistent 66, only_frozen 16. Check output: `runs/discovery/imja-v050-queue-check.json` (`npm run queue-check -- --scan 6abf186c8d08c0caa9a555e5 --report ../../runs/discovery/reclass-v050.json`).
- **Review queue:** 40 entries in `candidates`, all PENDING, one per body; 295 observations stored of 295 sent (every outcome `created` or `appended`; none `rejected`). The five unmapped: B115 `6abf1ad58d08c0caa9a55600`, B195 `6abf1ae38d08c0caa9a55608`, B206 `6abf1ae48d08c0caa9a55609`, B401 `6abf1ae78d08c0caa9a5560c`, B416 `6abf1ae88d08c0caa9a5560d`.
- **Against the 30 Sep scan record:** the largest area is lower for 7 bodies (B32, B74, B104, B109, B111, B118, B185: now the May–November maximum); inventory and GLO id are unchanged for all 40.
- **What D1 and D2 changed, measured on the stored outlines:** under the old rules 65 of the 295 observations lie in a registry lake's monitored region: 7 bodies entirely (B32, B33, B44, B46, B62, B96, B169) and B28 for 5 of 8; and the current outlines of B115 and B401 intersect. The queue would have held 32 entries.

**The runs**
- **Pre-check:** locate-only run `runs/discovery/imja-queue-locate.json` (25 requests, 5 min 45 s): 27,296 outlines, 553 bodies, 514 to follow, as on 30 Sep. `queue-check --precheck` (2 requests; `runs/discovery/imja-queue-precheck.json`): 514 of 514 body keys matched, none new, none renumbered; 632 of 633 dates reusable in full; 1 date to recompute. Go under the rule.
- **Recomputed date: 2026-09-28.** The Cloud Score+ image of granule `20260928T044701_20260928T045730_T45RWM` was generated on 2026-09-30T22:01Z, after the 30 Sep scan (2,493 Cloud Score+ images now, 2,492 then). 6 of 514 body rows differ between the two records of that date; no candidate changed. **The tile now has two `discovery_dates` records for 2026-09-28** (the older one is kept). `reclassifyScan` reads every record of a tile and would count that date twice; anything that reads rows must select by the scan's own date keys.
- **Scan:** 39 requests (36, plus 2 for the recomputed date, plus 1 retry of a dropped connection), 10 min 44 s; 324,848 pairs reused, 514 computed, 0 gaps.
- **Earth Engine in this step: 66 requests** (estimate 63). **Atlas: 350.4 MB** (`dataSize + indexSize`; 347.6 before): candidates 1.6 MB, the scan record 0.8 MB, one date record, 32 rows in `candidate_diagnostics` (the 30 Sep diagnostic's values for 16 candidates, loaded with `npm run load-diagnostics`). `reviews` is empty.
- **How the runs were started:** detached, through a wrapper that holds `SetThreadExecutionState` for its own lifetime (scratchpad `run-awake.ps1` plus a `.cmd` file per run); no power or sleep setting was changed. Commands inside the `.cmd` files: `fnm exec --using=24.21.0 cmd /c "npm run scan-tile -- --lake GL086925E27898N [--locate-only] --end 2026-09-29 --out ../../runs/discovery/<file>.json" > <log> 2>&1`, with `NODE_OPTIONS` set to the DNS preload.

**Review notes: drafted, not written**
- File: `docs/reviews/2026-10-02-imja-unmapped-candidates.json` (reviewer "Kushal", review date 2026-10-02; each note has the spectral finding of 30 Sep 2026 and the reviewer's by-eye finding of 2 Oct 2026, labelled; the by-eye sentences are the maintainer's, word for word).
- Dry run output: `runs/discovery/imja-review-notes-dry-run.json`. To write them after the OK: `npm run review-note -- --file ../../docs/reviews/2026-10-02-imja-unmapped-candidates.json --scan 6abf186c8d08c0caa9a555e5`.
- Open with the maintainer: the earlier `HANDOVER.md` chip remarks (lines 852–853, 892–893) are not in the drafts; the B416 "nearby" lake is 1.8 km away; where it was seen (it cannot be in the 1 km chip).

**Trace of the two nearby lakes (read-only; `runs/discovery/nearby-lakes-trace-2026-10-02.txt`)**
- **Near B206 (27.820703, 86.910345):** GLO_86.9105_27.82084 (largest GLO area 0.022 km², 2017–2024), centre 22 m from the point. Not a registry lake (nearest registry outline GL086917E27832N, 1,193 m). The point lies inside the located outline of body B123, which is a queued candidate (`6abf1ad78d08c0caa9a55602`). Not in the 46-lake recall set (not above 0.028 km²). B206's outline is 341 m and 352 m from Sachet's B123 outlines and 345–414 m and 356–427 m from GLO's yearly polygons (`b206-geometry.json`).
- **Near B416 (27.975455, 86.736954):** GLO_86.73716_27.97506 (0.033 km², 2017–2024), centre 48 m from the point. Not a registry lake (nearest: Imja Tsho, 18.7 km). Outside the scanned tile: 1,283 m west of its west edge, so not one of the 46 and with no scan body; the nearest body is B321 at 1,321 m. B416's outline is 1,823 m from the GLO centre. An outline-to-outline distance needs GLO's polygon file, which is not on this laptop.

**Next:** the maintainer's OK on the five notes (then write them) and the go-ahead for B to F. For C: read rows by the scan's date keys; the card wording changes approved at STOP 1 (the "no growth rate under the 2021–2025 rule" wording, the D9 reason text).

### After STOP 2 (2 Oct): notes approved with changes and written; B to F approved
- **Maintainer's changes to the notes:**
  - B416 uses the more exact sentence and names the source. The maintainer answered that the lake was seen through the review pack's Copernicus Browser link: "In false colour, a dark navy-blue lake is visible about 1.8 km to the west-south-west, at about 27.975455, 86.736954, outside the candidate's outline and outside the scanned tile. Seen in the wider view opened from the review pack's Copernicus Browser link, not in the 1 km chip." The sentence "It looks like open water, unlike the surface inside the outline." from the approved draft is kept after it.
  - The earlier chip remarks are back on B206, B115 and B401 as their own line, labelled "Earlier remark (chip review of 30 Sep 2026, recorded in HANDOVER.md; not the reviewer's finding)".
- **The five notes are written** to `reviews` (append-only) on 2026-10-02T02:58:59Z by `npm run review-note`: B195 `6abf1df3a7866dea54769081`, B416 `…082`, B206 `…083`, B115 `…084`, B401 `6abf1df4a7866dea54769085`. Reviewer "Kushal", review date 2026-10-02, action `note`; the candidates stay PENDING. Source file: `docs/reviews/2026-10-02-imja-unmapped-candidates.json`; what was stored: `runs/discovery/imja-review-notes-written.json`.
- **`reclassify-discovery` is to be fixed** so that it reads one record per date, the one the scan used, and 28 Sep 2026 is not counted twice; with a test.

### Open question: possibly unmapped water next to B115 and B401. Not reviewed.
- The 30 Sep diagnostic remarks (lines 852–853): "In the review-pack chips, B115/B401 lie along the edge of a larger unmapped blue-green feature."
- Nobody has reviewed that feature, and its position is not recorded. The maintainer's by-eye check of 2 Oct was about the surfaces inside the candidates' outlines.
- What the GLO reference holds there (`apps/api/reference/glo-lakes.json`, checked 2 Oct): no GLO lake centre lies inside the 1 km B115/B401 chip (centre 86.75482° E, 27.96212° N); the nearest is GLO_86.74644_27.96913 (0.003 km²), 1,135 m from the chip centre.
- The same diagnostic also remarks (lines 892–893) on "a larger unmapped teal feature to the east" of B206, "which is also not near-black in false colour". Not reviewed either. The only GLO centre near that chip is GLO_86.9105_27.82084 to the north-west (521 m from the chip centre; body B123, in the queue).
- To settle either one: look at the feature in the review pack's Copernicus Browser view, and, if it looks like water, check why the scan did not follow it (its stored body, if any, and the filter that removed it).

### STOP 3 (2 Oct): B to F built and checked. Waiting for the maintainer's approval, then commit and push. Nothing committed.
**State**
- Everything of Phase 3 is in the working tree, uncommitted. On approval: commit as "Phase 3: review system" and push. `docs/roadmap.md` is unchanged and stays out of the commit.
- `npm run typecheck` passes (shared, API, viewer); `npm test`: **35 suites, 372 tests pass**; `ng build` succeeds.
- The five frozen discovery files still match the SHA-256 values in `runs/discovery/purepu-2023-v050.run.txt`; `config/s2-method.json` and `src/ee/s2/*.ts` match `runs/discovery/purepu-v050.run.txt`. `src/analysis/growth.ts` gained one exported function (`sameSeasonJump`, a wrapper of the existing jump comparison for the cards); the growth rules themselves are unchanged.
- **Atlas: 350.5 MB of 512 MB** (346.7 data + 3.8 indexes; `npm run storage-stats`, 2 Oct). `reviews` holds the 5 notes and nothing else: no test action was written. B to F wrote nothing to Atlas.
- **Earth Engine in B to F: 6 map requests** (2 loads of Imja Tsho's page for screenshots, 3 scene-imagery requests each, as announced at STOP 1). Nothing else.
- Superseded lines above (left in place because `docs/pitch-numbers.md` cites this file by line): "No authentication; … No review workflow in the UI yet" (now: read-only mode and review actions), "Coverage page is an honest empty state; not built" (now: Limits and coverage), "Discovery (dry runs only; nothing stored as a candidate or sent to review)" (the Imja candidates are in the queue since STOP 2).

**B. Review actions**
- `apps/api/src/services/review.service.ts`: `reviewCandidate` (confirm → `promoteCandidate`, dismiss → `dismissCandidate`, needs more data and note → record only; then one `reviews` record) and `reviewFlag` (record only, keyed by the flag's content, with a copy of its evidence; the flag is never changed). A repeated confirm of a finished promotion adds no second record. Both existing candidate endpoints go through `reviewCandidate`.
- Routes (`apps/api/src/routes/reviews.routes.ts`): `GET /api/review/status`, `POST /api/review/unlock` (204; writes nothing), `GET /api/reviews?candidateId=|lakeId=`, `POST /api/reviews` (`{ subject: { kind: 'candidate', candidateId } | { kind: 'growth_flag', flagId }, action, reviewer, text }`). `GET /api/lakes/:id/flags` and `GET /api/overview` attach each flag's reviews (matched by lake, type, rule set and period, so they survive a growth run).
- "Needs more data" leaves a candidate PENDING on purpose: a new status would make a later detection open a second entry.

**C. Cards**
- Rules: `apps/api/config/review-tiers.json` (`review-tiers@0.1.0`, provisional) and `apps/api/src/analysis/reviewTiers.ts` (pure). Facts are gathered by `apps/api/src/services/card.service.ts`: a lake from its current-method records and open flags; a candidate from its scan body's stored rows (one record per date, the one that scan used) and the values in `candidate_diagnostics`. Routes: `GET /api/lakes/:lakeId/card`, `GET /api/candidates/cards`.
- A scan's rows are read once per process and kept (a finished scan's rows never change); the server warms the candidate cards, the overview and the coverage summary at start. First read against Atlas about 8 s, then about 0.5 to 2 s.
- Tier counts on 2 Oct (unchanged from STOP 1): lakes, confidence 17 / 19 / 11 and priority 4 / 18 / 25; candidates, confidence 8 / 8 / 24 and priority 2 / 4 / 34. Imja Tsho's card equals the STOP 1 mock-up value for value.
- Test fixtures `apps/api/test/fixtures/*.json` hold REAL stored facts (Imja Tsho; candidate B206), read from Atlas on 2 Oct, with their source in the file.

**D. Candidates page** (`apps/web/src/app/candidates/candidates.ts`): the approved note; filters Inventory and Review with live counts (each given the other filter); cards in two columns from 1100 px, one below; each card: header, `sx-review-card`, "What the scan saw", `sx-review-actions`. States: loading, error with Retry, "No candidates in the review queue", "No candidate matches these filters".

**E. Limits and coverage** (`apps/web/src/app/observation-coverage/coverage.ts`, route `/coverage`, six sections). Live parts from `GET /api/coverage` (`apps/api/src/services/coverage.service.ts`); fixed facts from `apps/web/public/reference/discovery-coverage.json`, built by `node scripts/reference/build-discovery-coverage.mjs` from `runs/discovery/reclass-v050.json`, `report-v040.json`, `imja-v050-queue.json` and `purepu-v050.json` (each named in the file with its SHA-256). Re-run the script if those reports change.
- Found while building: the scan's locating check finds all 46 Imja GLO lakes ("located"); the 13 of the recall figure are lakes whose body was located but never showed open water in enough years ("not re-found"). The page and `docs/pitch-numbers.md` 13.4 keep the two words apart. For Purepu only "located" exists (22 of 23); no recall figure has been computed there.
- The reason each of the 13 was not re-found is quoted from this file (lines 532–543 and 694–699), not derived; the date counts beside it are the 0.5.0 ones from the reclassification report.
- Landing page: link under "What Sachet does not do"; the landing map now draws inventory lakes only.

**F. Read-only mode**
- `apps/api/src/http/reviewGuard.ts`, mounted in `apps/api/src/app.ts` before the body parser: every request under `/api` that is not GET, HEAD or OPTIONS needs the header `X-Sachet-Review-Password` (name in `packages/shared/src/review.ts`), compared in constant time. `REVIEW_PASSWORD` unset: 403 `read_only` for every action. Missing or wrong: 401. After 10 wrong passwords in a minute from one address: 429 for that minute.
- **To set it:** add `REVIEW_PASSWORD=<at least 8 characters; plain letters, digits and punctuation>` to `apps/api/.env` and restart the API. It is not set today, so the deployed state is "View only, no actions accepted".
- Viewer: `apps/web/src/app/core/review-access.ts` (holds the typed password in memory only; an interceptor adds it to non-read requests to `/api/` and to nothing else; a 401 or 403 on an action drops it) and `apps/web/src/app/shared/review-lock.ts` (the top-bar control). Without it every action button is disabled, including "Measure this date".
- **When the viewer is public, serve it over HTTPS:** the password travels in a request header.
- Checked against the running API, both modes, with direct requests (transcripts `runs/phase3-screenshots/direct-requests-mode1.txt` and `-mode2.txt`, git-ignored; repeated by `apps/api/test/review-guard.test.ts` on a real HTTP server with the in-memory database): no password set → every write 403; throwaway password set for that one process → 401 without it and with a wrong one, 401 with the right one in the query string, 204 for unlock with the right one. The B206 candidate was PENDING with 1 review before and after.

**Other changes**
- `docs/pitch-numbers.md`: new section 13 (review queue, tier thresholds, the 24 against the 14, coverage facts, read-only mode); 4.3 and 4.4 no longer say "dry run only". `apps/api/test/discovery-coverage.test.ts` keeps section 13, the reference file and the rule files in step, and checks the new pages for excluded words.
- `README.md`: review endpoints, cards, read-only mode.
- Top bar: "Last monitoring run / No scheduled monitoring run yet" became "Scheduled runs / none yet" and "Latest measurement stored" became "Latest stored" (the full text is in the tooltips). With the review control the old labels overflowed the bar at 1440 and 1280.
- "Will burst" wording replaced in five places by "says nothing about whether or when a lake might drain". Negated uses of "forecast" and "predict" on earlier pages (sidebar, Overview, lake page, Methods, the Purepu headline sentence) are left as they are (asked at STOP 3). Also asked at STOP 3: whether the D9 reason should be one string; today a candidate that neither GLO nor the registry maps would read "large water body; …" instead of "large lake; …" (no such candidate is Medium today).
- Methods & sources: the "14 of 47" sentence now names its window (the GLO comparison, 2017–2024) and links to Limits and coverage.
- Lake page: the review card under the head card; review actions under each open flag; a one-column layout below 800 px (before, its two-column sections were squeezed on a phone).
- `scripts/dev/screenshot.mjs`: a `type:<css>=<text>` action (the text is not printed).

**How to run it here**
- API: `cd apps\api && fnm exec --using=24.21.0 cmd /c "set PORT=3099&& set NODE_OPTIONS=--import=file:///<path>/dns-public.mjs&& npx tsx --env-file-if-exists=.env src/server.ts"`. Use this form, not `npm run dev`, while tests or a typecheck run: `tsx watch` restarts the API when `packages/shared/dist` is rebuilt, and a stopped watcher's child can come back and take the port.
- Viewer: as before (`set API_PORT=3099&& npx ng serve --port 4200`). **After `packages/shared` changes, delete `apps/web/.angular/cache` before starting it:** the dev server otherwise serves a stale copy of `@sachet/shared` and the page stays blank ("does not provide an export named …").
- Screenshots: `runs/phase3-screenshots/` (git-ignored): Candidates, Review queue and Limits and coverage at 1440, 1280 and 390; view-only with no password, view-only with a password set, the unlock panel, and unlocked with an action form open (nothing was submitted); Imja Tsho's page at 1440 (unlocked) and at 390 (scene imagery blocked, so no further Earth Engine request).

**Known limits of this phase**
- Tiers are provisional and uncalibrated; two thresholds are new (large from 0.1 km²; separability met from half of the clear dates).
- The NDWI open-water check exists for 16 of the 40 candidates; glacier contact is not assessed for registry lakes.
- The password is one shared secret, not user accounts; the reviewer's name is free text. Wrong tries are counted per address as the API sees it (behind one proxy that is one address).
- A candidate card has no map: it gives the centre coordinates and the scene IDs. The outlines are stored with the candidate's observations.
- The lake page's phone layout is new and was checked at 390 px only for overflow.

**Next:** the maintainer's approval at STOP 3, then commit "Phase 3: review system" and push. Then Phase 4 from `docs/roadmap.md` (check first whether the newer roadmap has landed).

### STOP 3 approved (2 Oct): Phase 3 is finished, committed as "Phase 3: review system" and pushed
- **Approved as reported.** The maintainer's answers:
  - **B416 note:** kept as stored. No correcting note is needed.
  - **D9 reason, two strings on purpose:** "large lake; growth can't be assessed from the available clear images" for registry lakes and for candidates at lakes GLO maps; "large water body; …" for a candidate that neither GLO nor the registry maps (`apps/api/src/analysis/reviewTiers.ts`, the `noun`). Do not merge them.
  - **Negated "forecast" and "predict":** left as they are for now. **In the Phase 5 audit, list every instance so the maintainer can decide page by page.**
- **Starting list for that audit** (viewer only; `grep -rni "forecast\|predict" apps/web/src`, 2 Oct; run it again in Phase 5, because lines move):
  - `app/app.html`, sidebar note on every page: "Screening only — lakes are flagged for review by people, not forecast."
  - `app/core/format.ts`, `SCOPE_STATEMENT`, shown on Overview and on Methods & sources: "Sachet does not forecast outbursts or their timing, …"
  - `app/overview/overview.html`, twice: "Open change signals, not forecasts" and "Not a forecast."
  - `app/lake-detail/lake-detail.html`, growth-rate box: "A signal for review, not a forecast."
  - `app/methods/methods.ts`, source list: "Kahn et al. (2026) … Lake growth does not predict which lake bursts; …"
  - `app/landing/landing.html` and `app/purepu/purepu.html`: the Purepu headline sentence, "… not a flood forecast or timing prediction." (the approved pitch sentence, `docs/pitch-numbers.md` section 10).
- **Related wording to show in the same audit** (none of it is a claim by Sachet): "DHM's in-situ early-warning sensors" in `SCOPE_STATEMENT` (it describes DHM's sensors, as `CLAUDE.md` does); the ICIMOD report title "Potentially dangerous glacial lakes …" on Methods & sources (quoted as published); "HI-RISK" on the Purepu page (the name of the publisher). "Outburst" appears in the Rasuwa sentence and in the lake page's limits box; it is not on the excluded list.
- The pages and components added in Phase 3 use none of these words (grep, 2 Oct); `apps/api/test/discovery-coverage.test.ts` checks six of those files on every test run.
- **Still open after Phase 3:** `REVIEW_PASSWORD` is not set (the viewer is view-only until it is); the possibly unmapped water next to B115/B401 and east of B206 (above); the landing-map wait noted in Phase 2; the newer roadmap had not landed in `docs/roadmap.md` on 2 Oct.

**Next:** Phase 4 from `docs/roadmap.md`, in a new session. Read `CLAUDE.md` and this file first, and check `git log -- docs/roadmap.md` for the newer roadmap before quoting Phase 4.
