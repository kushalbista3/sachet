# Sachet — pitch-number evidence sheet

Every number here traces to a scan ID, an Atlas-sourced reference file, or a published source already cited
in `docs/HANDOVER.md`. This sheet does not introduce any new measurement, scan, threshold, or rule — it only
collects and sources numbers that already exist in the repository, and corrects a few rounding/attribution
slips found while assembling it (noted inline).

**Conventions**
- Football pitch = **7,140 m²** exactly. Every pitch conversion below is computed from that constant and is
  labelled *approximate* — it is a scale aid for a general audience, not a measurement.
- Numbers are quoted to the precision the source actually supports; nothing here is rounded beyond what the
  cited file states, and nothing is combined across different scans, bodies, or geometries.
- "Sachet" = this system's own Sentinel-2 measurement, always with its scan/body/scene provenance. "Published"
  = an external source already cited in `docs/HANDOVER.md`, never something sourced fresh for this document.

---

## 1. Scale of monitoring

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 1.1 | **47** (21 in Nepal, 25 in China, 1 in India) | Registry (inventory) glacial lakes Sachet monitors, split by the inventory's own country field | `docs/HANDOVER.md:68` — "47 registry lakes (ICIMOD 2020 inventory)"; countries and names: `docs/HANDOVER.md:1383` (Atlas, 2 Oct 2026) | Sachet currently tracks the 47 identified glacial lakes of the ICIMOD seed inventory: 21 in Nepal, 25 in the Tibet Autonomous Region of China and 1 in India. 10 of them have a common name | Yes | Never "Nepal's 47 lakes". This is the seed, not the universe — Sachet also screens for unmapped lakes (see §5) |
| 1.2 | **5,471** measured areas (in **37,005** stored records) | Sentinel-2 records stored under the current method ("one record per scene/date, gaps included"); 5,471 of them carry a measured water area | `docs/HANDOVER.md:69` and `:80`; breakdown: `docs/HANDOVER.md:1384` (Atlas, 2 Oct 2026) | Sachet has stored 5,471 measured lake areas (3,614 exact, 1,857 lower bounds), each with its water outline and full provenance. The other 31,534 records say why there is no area: 15,447 dates outside May–November were not attempted, 14,269 had no clear observation and 1,818 could not be measured | Yes, as "5,471 measured areas". Quote 37,005 only as "stored records" | Never "over 37,000 observations measured". The one record marked invalid (a catalog scene with a world-covering footprint) has no area and is excluded from analysis |
| 1.3 | **2017–2024 (8 years)** | Sentinel-2 years used for the Sachet-vs-GLO validation comparison | `apps/web/public/reference/glo-comparison.json` top-level `"years": "2017–2024"` | The core growth-rate validation (Imja and 46 other lakes) spans 8 years of satellite data | Yes | Other analyses use different ranges: the Imja discovery scan's window is 2016-01-01 to 2026-09-29 and the Purepu backtest's is 2016-01-01 to 2025-07-08. Images from before 2017 do exist in both windows, but few: 8 of the 633 dates used in the Imja tile and 14 of the 980 in the Purepu tile, the earliest on 2016-01-14 (`docs/HANDOVER.md:1386`). These are different purposes (locating bodies, not the registry validation) and should not be merged into one "years of data" figure |
| 1.4 | **2 October 2015 to 21 September 2026** | First and last stored area measurement across the 47 registry lakes | `docs/HANDOVER.md:1385` (Atlas, 2 Oct 2026): first scene `20151002T050646_20151002T051841_T44RPT` (lake GL082673E29802N), last `20260921T045701_20260921T050555_T45RUM` (lake GL085494E28508N) | Sachet's stored lake areas run from October 2015 to September 2026 | Yes, with the caveat | Thin before 2019: 557 of the 5,471 areas are from 2015–2018 (2 in 2015, 119 in 2016). Not "since 2016" and not a round number of years; the validated window is the 8 years in 1.3 |

---

## 2. Imja Tsho growth validation (Sachet vs. GLO reference)

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 2.1 | **Sachet: 0.056 km²/yr** (exact: 0.055825 km²/yr; 95 % interval 0.047 to 0.070) | Sachet's measured Imja Tsho growth rate, 2017–2024 | `apps/web/public/reference/glo-comparison.json`, entry `lakeId: "GL086925E27898N"` (Imja Tsho), fields `sachet.slope` and `sachet.ci95` | Sachet's satellite-based growth estimate for Imja Tsho | Yes | **Correction**: an earlier draft of this figure said 0.057; the stored value rounds to 0.056, not 0.057 |
| 2.2 | **GLO reference: 0.055 km²/yr** (exact: 0.055146 km²/yr; 95 % interval 0.046 to 0.064) | Published Glacial Lake Observatory growth rate for the same lake, same window | Same file, fields `glo.slope` and `glo.ci95`; dataset citation in the file: "Rawlins et al. (2025), Glacial Lake Observatory v1.02, doi:10.5281/zenodo.17802333, CC BY 4.0" | An independent, published growth-rate estimate for the same lake and years | Yes | — |
| 2.3 | **Verdict: "agree"** | Sachet and GLO growth rates agree within their combined uncertainty | Same file, field `verdict: "agree"`; method note in the file: "Sachet: Theil–Sen slope of May–November medians…GLO: least-squares slope of yearly areas…Agree = difference within the combined half-widths of the two intervals" | Two independent methods, satellite-measured and published, land on essentially the same growth rate for Imja Tsho | Yes | This is one lake out of 47 compared (see §3) |
| 2.4 | **+0.062 km²/yr** | A *different* number: Imja Tsho's 2021–2025 sustained-growth rule flag | `docs/HANDOVER.md:84` — "Flagged for review (sustained growth, 2021–2025): …Imja Tsho +0.062…" | This is the figure behind Sachet's operational "flag this lake for review" decision, not the GLO-comparison figure above | Yes, but only labelled as the growth-rule flag | **Do not present alongside 2.1/2.2 as if it were the same measurement** — different time window (2021–2025 vs. 2017–2024) and different method (Theil–Sen sustained-growth rule vs. the GLO-comparison regression). The source does not give more decimal precision than "+0.062" |

---

## 3. GLO comparison, all 47 lakes

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 3.1 | **32 of 47 agree** | Lakes where Sachet and GLO growth rates agree within uncertainty | `docs/HANDOVER.md:85`; `glo-comparison.json` field `counts.agree: 32` of `counts.compared: 47` | For most lakes Sachet independently reproduces the published growth rate | Yes | — |
| 3.2 | **1 differs marginally** (Tsho Rolpa) | One lake where the two estimates differ outside the combined uncertainty | `docs/HANDOVER.md:85,104` — "Tsho Rolpa differs marginally from GLO (+0.005 vs +0.012 km²/yr)" | One lake's measured growth rate is noticeably lower than published | Yes | Reported honestly as a miss, not smoothed over |
| 3.3 | **14 not yet computable** (7 + 7) | Lakes where Sachet cannot currently compute a comparable growth rate | `docs/HANDOVER.md:85`; `glo-comparison.json counts.cannotComputeShorelineHidden: 7, cannotComputeNearResolutionLimit: 7` | 7 lakes have a usually-hidden shoreline (cloud/shadow), 7 are too small for a reliable rate at 10 m resolution | Yes | The pre-drafted pitch line already in the repo (`docs/HANDOVER.md:86`): *"Compared against the Glacial Lake Observatory for all 47 lakes: 32 agree within uncertainty, 1 differs marginally, and 14 can't be computed yet."* |

---

## 4. Imja discovery recall (unmapped-lake screening)

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 4.1 | **33 of 46** | GLO lakes > 0.028 km² in the Imja tile that discovery-scan 0.5.0 re-finds, screening blind to the inventory | `docs/HANDOVER.md:108-112` — "re-finds 33 of the 46 GLO lakes > 0.028 km²"; `docs/HANDOVER.md:685` (results table) | Using only the discovery pipeline (no lake list given to it), Sachet independently re-locates 33 of 46 known lakes in one test tile | Yes, with the version number stated | **This is the current (0.5.0) number only.** `docs/HANDOVER.md` also contains earlier, now-superseded figures from older scan versions (24/46, 34/46) — do not quote those as current |
| 4.2 | **13 missed, broken down** | Why the other 13 GLO lakes weren't re-found | `docs/HANDOVER.md:108-112`: separability (5), merged body next to Imja (3), frozen dates (1), land-inflated matches before 0.4.0 (3), one lake with only-winter water (1) | The misses have specific, understood causes — not random noise | Yes | 5+3+1+3+1 = 13, verified |
| 4.3 | **40 bodies flagged for review, 5 unmapped** | Total review-worthy bodies from the Imja scan, and how many are not in GLO or the registry | `docs/HANDOVER.md:108-112` | Of everything the scan flags, only 5 are genuinely new candidates (not already a known lake) | Yes | Dry run only — nothing was stored as a candidate or sent to review |
| 4.4 | **5 of 5 unmapped candidates are snow/ice, not open water** | Spectral diagnostic result on the 5 unmapped candidates (B195, B416, B206, B115, B401) | `docs/HANDOVER.md:719-970` ("Diagnostic (30 Sep): spectra of the 0.5.0 unmapped candidates"), conclusion at `:955-956`: "all five Imja unmapped candidates are snow/ice surfaces…not open water" | **The Imja discovery scan did not discover any new lakes** — every unmapped candidate it flagged turned out, on inspection, to be snow or ice, not water | Yes — but phrase exactly as "found no new lakes," never "found new lakes" | Small sample (5 candidates, 10 observations vs. 22 reference observations, one tile) — `docs/HANDOVER.md:961-967` says explicitly this is "insufficient to freeze or change a rule." No discovery rule was changed by this diagnostic |

---

## 5. Purepu historical backtest

**Background** (published, not Sachet's): a supraglacial lake on Purepu Glacier (Tibet, transboundary to
Nepal via the Bhote Koshi/Lendhe catchment) drained on 8 July 2025, with reported impact at Rasuwagadhi,
Nepal. Source cited in the repo: HI-RISK *Rapid Hazard Assessment Report CN1* (Qiao Liu, Amrit Thapa, Jakob
Steiner; updated 9 July 2025), https://hirisk.org/wp-content/uploads/2025/07/RHA_CN1_PurepuGLOF-2.pdf
(`docs/HANDOVER.md:980-986`). First reported impact: **03:15 NPT, 8 July 2025 = 21:30 UTC, 7 July 2025**.

There are **two separate backtest runs**, over two different located bodies of the same real-world lake, and
they must not be merged into one row:

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 5.1 | **Headline: first flag 2022-05-02** | Body **B75**, scan `6abe0a00e8375e039ee386aa` ("Phase 6b look-ahead check"), imagery used only through **2023-06-01** (`--end 2023-06-02`, exclusive bound) | `docs/HANDOVER.md:1284-1319` | A scan limited to imagery available by June 2023 marks the lake STABLE_NEW from 2 May 2022 | Yes, this is the stronger of the two figures: hindsight is reduced to June 2023, not removed | **Footprint look-ahead caveat, retained verbatim from the source:** "B75 was located with imagery to 2023-06-01, so its footprint may still use outlines after 2022-05-02. That is not tested." (`docs/HANDOVER.md:1316-1317`) Do not claim the *complete* B75 footprint was known on 2022-05-02 |
| 5.2 | **Lead time: 1,162.7 days (3.18 years)** | Days from the 2022-05-02 flag to the first reported impact (2025-07-07 21:30 UTC) | `docs/HANDOVER.md:1315`, `:1354` | About 3.2 years passed between the review flag and the reported flood impact | Yes, with the framing below | **This is a historical persistence signal, not a flood forecast or a timing prediction.** Independently recomputed here from the dates: 2022-05-02 (scene time ~04:47 UTC) to 2025-07-07 21:30 UTC ≈ 1,162.7–1,162.9 days depending on time-of-day convention — matches the source to within rounding |
| 5.2b | **Conservative lead time: 767.7 days (2.10 years)** | Days from the look-ahead scan's imagery cut-off (last scene used: 2023-06-01, `20230601T044659_20230601T045722_T45RUM`) to the first reported impact (2025-07-07 21:30 UTC) | Computed from the dates in `docs/HANDOVER.md:1296-1298` (scan window), `:1339` (last scene) and `:986` (first reported impact); recorded at `docs/HANDOVER.md:1392` | The answer to "when would Sachet actually have shown this?": a scan run once the June 2023 imagery existed shows the lake as STABLE_NEW, about 2.1 years before the reported impact | Yes; use this figure when asked what a user of Sachet would have seen | Assumes a scan was run at the cut-off: there are no scheduled runs yet, and both Purepu runs are dry-run backtests. 767.7 days from the scene time (04:47 UTC); 767.9 from 00:00 UTC on 2023-06-01. **A historical persistence signal, not a flood forecast or a timing prediction** |
| 5.3 | **Cross-reference: first flag 2022-05-05** | Body **B15**, the full-imagery Phase 6 scan (imagery through 2025-07-08) | `docs/HANDOVER.md:1052-1055` | Using the larger, later-informed footprint, the same rules flag the lake three days later than 5.1 | Yes, but only alongside its own caveat | Larger look-ahead caveat than 5.1: B15's footprint is shaped by imagery up to 2025, so it is not a look-ahead-safe test on its own. Lead time for this figure: **1,159.7 days (3.18 years)**, same impact date (`docs/HANDOVER.md:1054`) |
| 5.4 | **Why never EMERGING** | The lake was flagged as STABLE_NEW, never as EMERGING | `docs/HANDOVER.md:1060-1067` (B15), `:1318-1319` (B75) | **B15** (imagery to July 2025): glacier adjacency only. The frozen rule (`near_glacier_perennial_ice_share`) requires visible perennial ice within 150 m; this lake sits on **debris-covered** glacier ice, which the rule does not detect as "glacier", and every other EMERGING condition passed. **B75** (imagery to June 2023): glacier adjacency and growth. At the 2023-06-01 cut-off its growth was −4,908 m² against the 16,279 m² required | Yes | This is a **documented blind spot** in the current rule, not a system failure to notice the lake — the lake WAS flagged for review (as STABLE_NEW) the whole time. Never simplify to "Sachet detected rapid growth" |

**Why two numbers exist, in one sentence:** Phase 6 tested "would Sachet ever have flagged this lake"
(answer: yes, from 2022-05-05, using the fullest available imagery to find the body); Phase 6b then asked
the harder question, "would Sachet have flagged it using *only* imagery available by June 2023" (answer:
yes, slightly earlier, from 2022-05-02) — reducing the advantage of hindsight in locating the lake's shape.

---

## 6. Purepu 2025 observations — Sachet vs. published

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 6.1 | **Sachet: 0.111 ± 0.018 → 0.461 ± 0.036 km²** (111,300 ± 17,740 m² → 461,095 ± 36,107 m²) | Body B15's measured growth within the 2025 season, 26 May → 28 June 2025 | `docs/HANDOVER.md:1114-1120` (area-series table rows; ± as defined at `:1087`) | Sachet's own satellite measurement shows the lake roughly quadrupling in 33 days in 2025 | Yes | This is Sachet's measurement of body B15 only — see §5 for the separate backtest-detection claim |
| 6.2 | **Published: 0.525 km² (10 June 2025) and 0.638 km² (7 July 2025)** | HI-RISK report's own Sentinel-2-derived areas | `docs/HANDOVER.md:982-984`, citing the HI-RISK RHA CN1 report (Liu, Thapa, Steiner, 2025) | An independent published source reports similar rapid growth, peaking just before the 8 July drainage | Yes, cited as published, not Sachet's own figure | Not Sachet's measurement — always attribute to HI-RISK, never present as a Sachet number. `docs/HANDOVER.md` records no ± for these published figures |
| 6.3 | **Sachet's 0.451 ± 0.036 km² on 7 July 2025 is a lower bound, below the published 0.64–0.75 km²** | Sachet measured 451,029 ± 35,711 m² for body B15 on 2025-07-07; the published range for the same period is 0.64–0.75 km² across three sources | `docs/HANDOVER.md:1122` (area-series row) and `:1126` — "Sachet's B15 area on 7 July 2025 (0.451 km²) is below the published 0.64–0.75 km²" | Sachet's own figure for that date is lower than the published range, likely because part of the lake system falls across separate located bodies | Yes, framed as "at least 0.45 km²", never as matching or exceeding the published figure | `docs/HANDOVER.md:1127-1129` notes two adjacent small bodies also held water that day (30,942 m² and 19,681 m²), so part of the system lies outside B15's own footprint. In the scan's own terms this observation is exact (3.1 % of the footprint obscured), not a lower-bound observation: it is a lower bound for the whole lake only |

---

## 7. Purepu 2023 growth — included, with a scope caveat

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 7.1 | **0.339 ± 0.031 km² (339,273 ± 30,972 m²) on 2023-07-16** | Peak 2023-season area, body B15, full-imagery scan | `docs/HANDOVER.md:1143` — "rising to 339,273 ± 30,972 m² on 2023-07-16 (0% obscured)" | Checked directly against the repository: this ~0.34 km² figure IS supported, as a rounding of the exact stored value | Yes, but only attributed to the full-imagery scan | **Scope caveat — important:** this was seen only by the Phase 6 full-imagery scan (B15). The look-ahead-constrained Phase 6b backtest (B75, §5.1) never saw this: its only 2023 observation was a much smaller 44,407 ± 11,205 m² (0.044 ± 0.011 km²) on 2023-06-01 (`docs/HANDOVER.md:1339`), because its imagery was cut off before the mid-2023 growth happened. **Do not attach this number to the "flagged years before the flood using only data available by June 2023" pitch claim** — that claim rests on §5.1 alone |

---

## 8. Football-pitch conversions (approximate; ÷ 7,140 m²)

| Area | m² | ± (m²) | ≈ Football pitches | ± (pitches) |
|---|--:|--:|--:|--:|
| Imja Tsho annual growth, Sachet (§2.1) | 55,825 | 46,850 to 69,875 (95 % interval) | ≈ 7.8 pitches/year | 6.6 to 9.8 |
| Imja Tsho annual growth, GLO (§2.2) | 55,146 | 46,284 to 64,008 (95 % interval) | ≈ 7.7 pitches/year | 6.5 to 9.0 |
| Purepu B75, 2023-06-01 (§5, §7) | 44,407 | ± 11,205 | ≈ 6.2 pitches | ± 1.6 |
| Purepu B15, 2023 peak, 16 July 2023 (§7.1) | 339,273 | ± 30,972 | ≈ 47.5 pitches | ± 4.3 |
| Purepu B15, 26 May 2025 (§6.1) | 111,300 | ± 17,740 | ≈ 15.6 pitches | ± 2.5 |
| Purepu B15, 28 June 2025 peak (§6.1) | 461,095 | ± 36,107 | ≈ 64.6 pitches | ± 5.1 |
| Purepu B15, 7 July 2025, Sachet (§6.3) | 451,029 | ± 35,711 | ≈ 63.2 pitches | ± 5.0 |
| Purepu, published, 10 June 2025 (§6.2) | 525,000 | none recorded | ≈ 73.5 pitches | |
| Purepu, published, 7 July 2025 (§6.2) | 638,000 | none recorded | ≈ 89.4 pitches | |

All conversions computed as `area_m2 / 7140`, rounded to one decimal place. The ± of a Sachet area is
0.5 × perimeter × 20 m (`docs/HANDOVER.md:1087`).

**When spoken, use whole pitches** ("about 8 a year", "about 65"): one decimal is finer than the ±.

---

## 9. Never claim

- Never claim **"continuous monitoring."** Say: *"every clear Sentinel-2 image, roughly every 5 days when
  the sky allows."*
- Never claim **"early warning."**
- Never say **"Sachet warned of the flood"** or **"Sachet predicted the flood."** A STABLE_NEW flag is a
  review signal, not an alarm.
- Never claim Sachet caught or predicted the **2026 Rasuwa avalanche**; it was a rock-and-ice avalanche that
  dammed the Lhende Khola, not a glacial lake outburst — this system would not have caught it.
- Never claim the Imja scan **discovered new lakes**; all 5 unmapped candidates were reviewed as snow/ice
  (§4.4).
- Never present Sachet's measured Purepu area as the published area; quote Sachet's figure as **"at least"**
  where it is lower than published (§6.3).
- Never claim **forecasting of timing, flood extent, or flood depth**.
- Never say **"AI"**. Sachet's own steps are fixed, documented rules.
- Never say **"dangerous lakes"**. Say "identified glacial lakes"; the phrase appears in the cited ICIMOD
  report title, quoted as published.
- Never say anyone or anything is **"at risk"**. Say "features near the estimated flow path".
- Never say a place **"will flood"**.
- Never say **"Nepal's 47 lakes"**: 21 are in Nepal, 25 in China and 1 in India (§1.1).
- Never call the 37,005 stored records **"measurements"** or **"observations"**: 5,471 carry a measured
  area (§1.2).

---

## 10. Final pitch sentences

**Purepu (headline):**
> "A Sachet scan limited to imagery available by June 2023, two years before the 2025 event, marks the
> Purepu water body `STABLE_NEW` from 2 May 2022. This is a historical persistence signal, not a flood
> forecast or timing prediction."
(39 words; traceable to §5.1 and §5.2b.)

**Imja validation:**
> "For Imja Tsho, Sachet's satellite-measured growth rate (0.056 km² per year) matches the published
> Glacial Lake Observatory rate (0.055 km² per year) within uncertainty."
(26 words; traceable to §2.1–2.3.)

**Imja discovery recall:**
> "Screening blind to the lake inventory, Sachet re-found 33 of 46 known lakes in a test area — and found no
> new, previously unmapped lakes there."
(24 words; traceable to §4.1, §4.4.)

Each sentence: no flood-timing claim, no AI claim, no "continuous monitoring" claim, Sachet vs. published
kept separate, and the Imja discovery result is not overstated as a discovery.

---

## 11. Quality-check log

**Verified directly against repository evidence (file:line or JSON field cited inline above):**
- Worktree `.worktrees/aa4d1a4` confirmed clean, detached at `aa4d1a4499a90b41db84a0b87523bc3e8fdefdd7`
  ("Phase 4.6b: discovery-scan 0.5.0"), before removal.
- Every number in §1–§9 traced to its cited `docs/HANDOVER.md` line or `glo-comparison.json` field; re-read
  each citation after writing this document to confirm it says what is quoted.
- Scan IDs `6abe0a00e8375e039ee386aa` (Phase 6b, B75) and the Phase 6 scan producing B15 cross-checked against
  `docs/HANDOVER.md:1296` and `:1032-1033`, and against the local (gitignored) run artifacts
  `runs/discovery/purepu-2023-v050.json` and `runs/discovery/purepu-analysis/lookahead-report.json`, which
  independently confirm `scanId`, `bodyId: "B75"`, `firstFlag: "2022-05-02"`, and the underlying per-date area
  series.
- Re-derived both lead times from the raw dates (2022-05-02 and 2022-05-05 to 2025-07-07 21:30 UTC): computed
  1,162.7–1,162.9 and 1,159.7–1,159.9 days depending on whether the first-flag scene's acquisition time is
  included — consistent with the 1,162.7-day and 1,159.7-day figures already in `docs/HANDOVER.md`.
- Confirmed `2022-05-02`, `2023-06-01`, `1,162.7 days`, and `3.18 years` are internally consistent with each
  other (all from the same scan, body B75).
- Confirmed the Imja and Purepu numbers are not drawn from mismatched geometries: Imja figures all cite tile
  `T86.75E27.75N` / lake `GL086925E27898N`; Purepu figures all cite tile `T85.50E28.25N` and name the specific
  body (B75 or B15) for every figure.
- Football-pitch conversions recomputed from `area_m2 / 7140` exactly (§8).
- Published Purepu figures (0.525, 0.638, 0.64–0.75 km²) traced to the HI-RISK RHA CN1 report citation already
  present in `docs/HANDOVER.md:980-997` — not sourced fresh for this document.

**Could not be independently verified:**
- Whether a discovery scan run with its own cutoff at, say, May 2022 (rather than June 2023) would locate the
  same B75 geometry and reach the same flag date — `docs/HANDOVER.md:1056-1059` and `:1316-1317` both note this
  specific counterfactual was never run ("Requires Earth Engine… not run"). The 2022-05-02 figure is the
  correct, sourced answer to "what would the June-2023-imagery-limited scan have shown," not to "what would a
  May-2022-imagery-limited scan have shown."

**Deliberately left out of the pitch numbers, and why:**
- Earlier Imja discovery recall figures (24/46, 34/46) from superseded scan versions (0.3.0/0.4.0 prior to
  reclassification) — only the current 0.5.0 figure (33/46) is current.
- A precise decimal for the Imja +0.062 km²/yr growth-flag figure — the source (`docs/HANDOVER.md:84`) does
  not give more precision than three significant figures, so none is invented here.
- Any Purepu figure for a hypothetical "pre-2022 scan" — not run, would be speculative.

**Corrections made from the original brief while assembling this sheet:**
- Imja growth corrected from the brief's "0.057" to the sourced "0.056" km²/yr (exact: 0.055825).
- `docs/HANDOVER.md`'s two summary lines (around what are now lines 42 and 114) previously said the Purepu
  flag date was "2022-05-05" without naming the body; corrected to name both figures (B75: 2022-05-02; B15:
  2022-05-05) so the top-of-file summary matches the detailed Phase 6/6b sections.

**Corrections on 2 Oct 2026 (fact check against Atlas; sources in the last section of `docs/HANDOVER.md`):**
- §1.1: country split added (21 Nepal, 25 China, 1 India); "47 named lakes" removed (10 have a common name).
- §1.2: "over 37,000 observations measured" replaced: 37,005 stored records, 5,471 with a measured area.
- §1.3 and new §1.4: pre-2017 dates in the scan windows, and the span of the stored areas (2015-10-02 to
  2026-09-21).
- §5.1 and "Why two numbers exist": the look-ahead wording no longer says the lake "would already have
  been flagged on 2 May 2022"; hindsight is reduced, not removed. New §5.2b gives the conservative lead
  time (767.7 days). §5.4 states the EMERGING reasons per body.
- §6.1: "six weeks" corrected to 33 days. §6.3 retitled. ± added to every quoted area (§2, §6, §7, §8).
- §9: "AI", "dangerous lakes", "at risk", "will flood", "Nepal's 47 lakes" and the 37,005 wording added.
- §10: the Purepu sentence reworded to match §5.1.

**Remaining caveats for the pitch, in one place:**
- Purepu: the headline 2022-05-02 date still carries the footprint look-ahead caveat (§5.1) — the lake's
  *shape* on that date is not independently confirmed, only its flagged status.
- Imja: two different "growth rate" numbers exist for the same lake (0.056 validated vs. 0.062 operational
  flag) — never present them as the same figure.
- Discovery: the Imja tile result is one tile, one lake inventory cross-check — not a general discovery
  recall claim across the whole area of interest, which has not been scanned.
- All Purepu backtests are dry runs: nothing was stored as a candidate or sent to human review.
