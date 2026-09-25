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
| Phase 4.5 (in progress) | Discovery scanner for one tile; candidates and review pages show discovery evidence. See "Phase 4.5 status" |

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
- Discovery scanner exists for one tile at a time but has **not yet completed a full (non locate-only) scan**; no candidates stored yet. No tiling of the whole area of interest yet.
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
`compare-glo`, `scan-tile`, `repeat-locate`, `mark-invalid`, `migrate-storage`, `export-backup`, `load:inventory`.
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

**Next:** make the per-date step resumable and robust before retrying: (1) cache each date's
per-body histograms/counts in MongoDB (CLAUDE.md: never recompute a scene already measured), so
a rerun continues where it stopped; (2) a date that still fails after retries is recorded as a gap
(no clear observation, reason: Earth Engine failure) instead of aborting the scan; (3) consider
Earth Engine batch exports for this step (CLAUDE.md prefers them for long series; needs an export
destination the maintainer confirms). Then run the full Imja scan, review candidates by hand
(report misses and false positives honestly), then propose tiling with the Earth Engine cost.
