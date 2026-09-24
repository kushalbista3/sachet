# Sachet (सचेत) — project rules (always follow)

## What this is
A satellite monitoring system for glacial lakes in the Nepal-relevant Himalaya,
built on Google Earth Engine. It tracks lake area over time and flags abnormal
growth so a dangerous lake stops being unnoticed.
The name means "alert, aware, vigilant" in Nepali. The system's job is awareness:
making sure no dangerous lake goes unnoticed. It is never a forecast.
The lake inventory is a SEED, not the universe. It exists to validate the
measurement engine. Sachet must also scan high-altitude Nepal and its transboundary
upstream catchments for water bodies nobody has mapped, and send credible ones to
human review. A confirmed discovery joins the same registry and is monitored by the
same pipeline as an inventory lake. Nothing in the architecture may assume the
inventory contains every lake that can ever exist.

## What it is NOT — never claim otherwise anywhere in code, UI, or docs
- It does NOT predict when a lake will burst. Outburst triggers act over hours;
  satellite revisit is days. No output may imply a timing forecast.
- It does NOT detect rock/ice avalanches, landslide dams, or slope failures.
  The August 2026 Rasuwa flood was a rock-and-ice avalanche that dammed the
  Lhende Khola, NOT a glacial lake outburst — this system would not have caught
  it. Say so plainly wherever the project is described.
- It is NOT an alerting authority. It flags candidates for human review. No
  alert is ever issued automatically.
Language rule: "flagged for review", "abnormal growth", "screening".
Never "warning", "prediction", "imminent", "will burst", "risk score".

## Scientific honesty rules
- Every number in the UI traces to an observation: sensor, scene ID, acquisition
  date, and the method that produced it. No value appears without provenance.
- Cloud gaps are data, not silence. If a lake has no clear observation for N
  days, the UI says so explicitly. Never interpolate across a gap and present
  the result as an observation.
- Uncertainty travels with every area measurement (pixel count at the given
  resolution, plus the threshold method used). A lake near the resolution limit
  is labelled as such.
- No fabricated inventories, coordinates, lake names, settlement locations or
  historical events. If a data source is not loaded, the UI shows an empty state.
  I will supply real source data myself.
- Backtests are reported honestly, including misses and false positives.

## Data sources (I will confirm access; do not invent URLs or asset IDs)
- Sentinel-2 L2A (optical, 10m) — primary area measurement
- Sentinel-1 GRD (C-band SAR) — monsoon and cloud fallback
- Landsat collection — long historical baseline
- A DEM (Copernicus DEM or NASADEM) — elevation and terrain masking
- A precomputed flow-direction dataset from the Earth Engine catalog (MERIT Hydro
  or HydroSHEDS) — downstream flow paths
- A glacial lake inventory (ICIMOD/HKH or RGI) as seed geometries — I will
  supply this; do not hardcode lake lists
Look up exact Earth Engine asset IDs in the official catalog and show them to me
before using them. Ask me before adding any source I have not named.

## Stack: MEAN, everywhere possible
- MongoDB: lakes as GeoJSON with 2dsphere indexes; area measurements in a
  time-series collection; flags, reviews and job history as ordinary collections.
  Use Mongoose with schema validation.
- Express + Node.js (TypeScript): the API, and all Earth Engine processing via
  the official @google/earthengine JavaScript client, authenticated server-side
  with a service account key. The key file is never committed; load it from an
  env var path and add it to .gitignore.
- Angular (current stable, standalone components): the UI. Leaflet or MapLibre
  for the map; Earth Engine map tiles (getMapId) for imagery overlays; a charting
  library for time series.
- Agenda (MongoDB-backed) for scheduled monitoring runs. No Redis.
- If something genuinely cannot be done well in this stack, stop and tell me why
  before adding another language or service. Do not add Python silently.

## Technical rules
- Keep all Earth Engine code behind one service module boundary; never scatter
  ee.* calls through routes or controllers. Wrap the callback-style EE client in
  promises in that module only.
- Respect Earth Engine limits: prefer batch exports for long time series, cache
  every measurement in MongoDB, and never recompute a scene already measured.
- Water delineation uses an adaptive threshold (Otsu, computed from an EE
  histogram reducer over a buffer around each lake), never a single global fixed
  index threshold.
- In steep terrain SAR suffers layover and radar shadow, and optical suffers
  cast shadow at high solar zenith. Mask both, and record what was masked.
- Every processing step is reproducible: same inputs, same output, logged params.

## Working rules
- One phase at a time. At the end of each: run it, summarize changed files, list
  what I should check, commit as "Phase X: <name>", and STOP.
- No mock data, no placeholder

## What the research says (Kahn et al. 2026, arXiv 2608.12422) — follow it
- Lake growth does NOT predict which lake bursts. Growth is a change signal that
  tells a human where to look. Never rank lakes by growth alone and never present
  growth as burst likelihood.
- Keep "which lake" (slow terrain/susceptibility prior) and "when" (antecedent
  weather trigger) as separate signals. Never blend them into one number.
- Any skill Sachet reports must compare flagged lakes against similar lakes
  within ~50 km, and hold out whole regions in evaluation. Unmatched comparisons
  inflate scores.
- Small supraglacial lakes are the weakest case in the literature. Claims about
  them rest on Sachet's own backtest, reported honestly, including misses.
- Sachet complements DHM's in-situ early-warning sensors. It does not replace them.