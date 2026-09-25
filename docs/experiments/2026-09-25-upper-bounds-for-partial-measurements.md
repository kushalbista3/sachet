# Upper bounds for partial measurements (tested 25 Sep 2026, deferred)

## Why
Under growth-rules@1.4.0 a May–November year enters the sustained-growth slope only if at
least half of its usable scenes are exact. That leaves **7 of 47 lakes** with no computable
growth rate because almost every clear scene is a **lower bound**: part of the shoreline is
hidden (terrain shadow, snow/ice at a glacier front, cloud). The Glacial Lake Observatory
(GLO, 2017–2024) shows some of them growing fast, e.g. GL086447E27946N +0.038 km²/yr,
GL088066E27933N +0.014, Thulagi (GL084485E28488N) +0.013. (The other 7 uncomputable lakes are
small lakes whose measurements are all near the resolution limit; a separate limit.)

## Idea
Give every partial measurement an **upper bound** as well: measured water plus the masked
pixels connected to it inside the search region (the most the lake could be if every hidden
pixel were water). Each year then has a range. A lake counts as growing if later years' lower
bounds rise above earlier years' upper bounds, or the trend through the ranges is clearly above zero.

## What was tested (read-only, nothing stored)
The exact upper bound is not stored, so a **loose upper bound from stored data** was used:
measured area + (share of the lake zone masked, any type) × lake-zone area, from each record's
`method.params.lakeZoneMaskedFractions.anyMasked` and the lake zone in `analysis_regions`.
It is an upper bound only while the lake stays inside its lake zone, and it counts masked
pixels anywhere in the zone, not only those connected to the water.

Rules tested (provisional): year range = [median of scene lower bounds, median of scene upper
bounds]; a year qualifies with ≥ 3 usable May–November scenes (no exact-share requirement).
- Separation test: Theil–Sen of pairwise worst cases (later lower − earlier upper) meets the
  existing thresholds (≥ 0.01 km²/yr and ≥ 2 %/yr).
- Trend test: Theil–Sen of range midpoints meets the thresholds and its 95 % interval (whole-year
  bootstrap, each year drawn uniformly inside its range) is above zero.
- Flag if either; window as the rules (5 years as of the last finished season); GLO comparison 2017–2024.

Two variants: (A) exact scenes also given ± uncertainty; (B) exact scenes kept as points, as today.

## Result: the loose bound is too loose
- The hidden term was **0.36 to 6.6 km² per partial scene**, often larger than the lake.
- Target lakes got rates with useless intervals and no flag (GL086447E27946N +0.23, 95 %
  −0.07 to +0.43; GL088066E27933N +0.005, −0.05 to +0.06; Thulagi +0.001, −0.03 to +0.03).
  Their "agreement" with GLO came only from the width of the intervals.
- Variant A removed every flag, including Imja Tsho and Lower Barun (required to stay unchanged). **Fails.**
- Variant B kept Imja and Lower Barun flagged and created no flag on the 18 GLO-stable lakes,
  but changed other results: GL086530E28135N lost its flag (its mostly-lower-bound 2025 enters
  with a huge range) and GL087636E28093N gained one (GLO does show it growing, +0.010).

## Exact version (not built): cost estimate
Re-measure each partial scene once in Earth Engine with the stored threshold and masks:
vectorise water ∪ masked pixels in the search region and keep the parts touching the measured
water. About one request per scene at ~3.5 s, 4 in parallel.
- Test set (14 no-rate lakes + 18 GLO-stable lakes + Imja + Lower Barun): **748 scenes, ~15–25 min, ~750 requests.**
- All 47 lakes: **966 scenes, ~20–35 min.**
- Plus ~1–2 h to write and check the read-only function. Results would go to a file only.

## Status
**Deferred** by the maintainer (25 Sep 2026). No stored data or rules were changed. The
experiment scripts were throwaway; to repeat, re-implement from the definitions above
(inputs: `currentSeries`-style records with `method.params.lakeZoneMaskedFractions`, and
`analysis_regions.content.regions.lakeZone`).
