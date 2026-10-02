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
| 4.3 | **40 bodies flagged for review, 5 unmapped** | Total review-worthy bodies from the Imja scan, and how many are not in GLO or the registry | `docs/HANDOVER.md:108-112` | Of everything the scan flags, only 5 are genuinely new candidates (not already a known lake) | Yes | The 30 Sep result was an offline dry run. On 2 Oct 2026 scan `6abf186c8d08c0caa9a555e5` stored the same 40 as review-queue entries (§13.1). Being in the queue means waiting for a person's review, nothing more |
| 4.4 | **5 of 5 unmapped candidates are snow/ice, not open water** | Spectral diagnostic result on the 5 unmapped candidates (B195, B416, B206, B115, B401) | `docs/HANDOVER.md:719-970` ("Diagnostic (30 Sep): spectra of the 0.5.0 unmapped candidates"), conclusion at `:955-956`: "all five Imja unmapped candidates are snow/ice surfaces…not open water" | **The Imja discovery scan did not discover any new lakes** — every unmapped candidate it flagged turned out, on inspection, to be snow or ice, not water | Yes — but phrase exactly as "found no new lakes," never "found new lakes" | Small sample (5 candidates, 10 observations vs. 22 reference observations, one tile) — `docs/HANDOVER.md:961-967` says explicitly this is "insufficient to freeze or change a rule." No discovery rule was changed by this diagnostic. On 2 Oct 2026 a reviewer also checked the five by eye and recorded a review note on each (§13.1) |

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
| 7.1 | **0.339 ± 0.031 km² (339,273 ± 30,972 m²) on 2023-07-16** | Largest 2023-season area in the stored record, body B15, full-imagery scan | `docs/HANDOVER.md:1143` — "rising to 339,273 ± 30,972 m² on 2023-07-16 (0% obscured)" | Checked directly against the repository: this ~0.34 km² figure IS supported, as a rounding of the exact stored value | **Not as the 2023 peak** (see the drainage caveat). The stored value may be quoted only with that caveat, attributed to the full-imagery scan | **Drainage caveat (added 2 Oct 2026):** Xu et al. date the 2023 drainage to 12–15 July — `docs/HANDOVER.md:992`: "a 2023 drainage between 12 and 15 July, and the 8 July 2025 GLOF" (Xu et al., EGUsphere preprint 2026, PlanetScope). This observation is dated 16 July, so it may include a wet bed after drainage; **it is not safe to quote as the 2023 peak.** The difference is recorded as not resolved (`docs/HANDOVER.md:1148-1149`). The story pages show 26 June 2023 instead (§12.1, P5) and do not show 0.339. **Scope caveat — important:** this was seen only by the Phase 6 full-imagery scan (B15). The look-ahead-constrained Phase 6b backtest (B75, §5.1) never saw this: its only 2023 observation was a much smaller 44,407 ± 11,205 m² (0.044 ± 0.011 km²) on 2023-06-01 (`docs/HANDOVER.md:1339`), because its imagery was cut off before the mid-2023 growth happened. **Do not attach this number to the "flagged years before the flood using only data available by June 2023" pitch claim** — that claim rests on §5.1 alone |

---

## 8. Football-pitch conversions (approximate; ÷ 7,140 m²)

| Area | m² | ± (m²) | ≈ Football pitches | ± (pitches) |
|---|--:|--:|--:|--:|
| Imja Tsho annual growth, Sachet (§2.1) | 55,825 | 46,850 to 69,875 (95 % interval) | ≈ 7.8 pitches/year | 6.6 to 9.8 |
| Imja Tsho annual growth, GLO (§2.2) | 55,146 | 46,284 to 64,008 (95 % interval) | ≈ 7.7 pitches/year | 6.5 to 9.0 |
| Purepu B75, 2023-06-01 (§5, §7) | 44,407 | ± 11,205 | ≈ 6.2 pitches | ± 1.6 |
| Purepu B15, 16 July 2023 (§7.1; not safe to quote as the 2023 peak) | 339,273 | ± 30,972 | ≈ 47.5 pitches | ± 4.3 |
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

---

## 12. Story-page image chips (Phase 2, added 2 Oct 2026)

The Purepu case study (`/purepu`) and the landing page (`/`) show Sentinel-2 natural-colour image chips,
rendered once and saved in `apps/web/public/story/chips/`. This section lists every chip with the area the
page quotes and its source. It adds no measurement: every area was already stored in Atlas or recorded in
`docs/HANDOVER.md`.

**Conventions for this section**
- km² values are rounded from the m² given here. Whole pitches are `area_m2 / 7140` rounded to the nearest
  whole number; they are approximate, a scale aid and not a measurement (§8).
- Scene IDs are `COPERNICUS/S2_SR_HARMONIZED` image IDs. When the chips were rendered (2 Oct 2026), every
  granule's product ID was the one the stored record had been computed from.
- The page shows a Sachet area only with its ±, its date and its scene ID.
- Natural colour (B4/B3/B2), 5 m per image pixel. The brightness stretch is a display setting, not a
  measurement: 0–8000 with gamma 1.6 for the Purepu frame, 0–5000 with gamma 1.4 for the Imja frame
  (`apps/api/config/story-chips.json`, with the reason).

### 12.1 Purepu chips

Frame: 2.0 km × 2.0 km, the same for every chip, centred on the full-scan body's footprint
(85.6448° E, 28.4050° N), UTM zone 45N.

| # | Date | Scan · body | Scene | Area (m²) | km² | ≈ whole pitches | On the page | Source |
|---|---|---|---|--:|--:|--:|---|---|
| P1 | 2019-05-18 | look-ahead `6abe0a00e8375e039ee386aa` · B75 | `20190518T044701_20190518T045535_T45RUM` | 49,315 ± 11,808 | 0.049 ± 0.012 | 7 | exact; near resolution limit | `docs/HANDOVER.md:1325`; Atlas scan record (2 Oct 2026) |
| P2 | 2020-05-22 | look-ahead · B75 | `20200522T044711_20200522T045411_T45RUM` | 24,355 ± 8,298 | 0.024 ± 0.008 | 3 | exact; near resolution limit | `docs/HANDOVER.md:1330`; Atlas scan record |
| P3 | 2022-05-02 | look-ahead · B75 | `20220502T044711_20220502T045548_T45RUM` | 84,803 ± 15,485 | 0.085 ± 0.015 | 12 | exact; the flag date (§5.1) | `docs/HANDOVER.md:1334`; Atlas scan record |
| P4 | 2023-06-01 | look-ahead · B75 | `20230601T044659_20230601T045722_T45RUM` | 44,407 ± 11,205 | 0.044 ± 0.011 | 6 | exact; near resolution limit; the last image the look-ahead used | `docs/HANDOVER.md:1339`; §8 |
| P5 | 2023-06-26 | full `6abdff958131eaeaa9da9dc4` · B15 | `20230626T044701_20230626T045632_T45RUM` | 297,973 ± 29,026 | 0.298 ± 0.029 | 42 | exact (0.0 % obscured); "measured later, in the full record" | `docs/HANDOVER.md:1109`; Atlas scan record (2 Oct 2026) |
| P6 | 2025-05-26 | full · B15 | `20250526T044721_20250526T045731_T45RUM` | 111,300 ± 17,740 | 0.111 ± 0.018 | 16 | exact; "measured later, in the full record" | `docs/HANDOVER.md:1115`; §6.1 |
| P7 | 2025-06-28 | full · B15 | `20250628T045721_20250628T050829_T45RUM` | 461,095 ± 36,107 | 0.461 ± 0.036 | 65 | exact; "measured later, in the full record" | `docs/HANDOVER.md:1120`; §6.1 |
| P8 | 2025-07-07 | full · B15 | `20250707T045241_20250707T045238_T45RUM` | 451,029 ± 35,711 | 0.451 ± 0.036 | 63 | "at least" (§6.3); "measured later, in the full record" | `docs/HANDOVER.md:1122`; §6.3 |
| P9 | 2025-08-22 | none | `20250822T045659_20250822T050810_T45RUM` | none | none | none | image only: no outline, no area, "no Sachet measurement" | Earth Engine listing, 2 Oct 2026 (`apps/web/public/story/manifest.json`) |

- **P9, the "after the event" image:** both scans end on 2025-07-07 (`--end 2025-07-08`, exclusive), so Sachet
  has no outline and no area for any later date. The date was chosen by a rule fixed beforehand: the first
  Sentinel-2 granule from 9 July 2025 with at least 90 % of the frame clear by Cloud Score+ (`cs_cdf` ≥ 0.6,
  the method's own cloud test). 22 August 2025 is that granule (99.0 % clear); the 22 granules before it,
  from 10 July, were 0.0 % to 82.7 % clear. The 8 July 2025 image, taken while the lake was draining, is
  deliberately not used.

- **Published, on the 7 July 2025 card, kept apart from P8:** 638,000 m² = 0.638 km² ≈ 89 whole pitches
  (HI-RISK RHA CN1; §6.2, §8). Not Sachet's figure.
- **Selection rule for P1–P4:** the first exact May–November water observation of each year in the
  look-ahead scan (`docs/HANDOVER.md:1323-1339`). The first exact date of the third year is the flag date,
  2 May 2022 (§5.1). The look-ahead scan's own evidence dates are the *last* exact date of each year
  (2019-06-05, 2020-06-11, 2022-05-15, 2023-06-01; `docs/HANDOVER.md:1344-1345`); the page shows the first
  instead, so that the flag date is one of the chips.
- **P5** is the full scan's 26 June 2023 observation (`docs/HANDOVER.md:1109`), which is before the
  published 2023 drainage (12–15 July). The maintainer chose it on 2 Oct 2026 in place of 16 July 2023,
  whose 0.339 km² may include a wet bed after drainage (§7.1). **P6–P8** are the full-scan dates already
  in §6.
- **Growth condition (§5.4), shown by P1 and P4:** 49,315 m² (2019-05-18) → 44,407 m² (2023-06-01)
  = −4,908 m², against the 16,279 m² required.
- **STABLE_NEW rule:** exact May–November water in at least 3 different years
  (`docs/HANDOVER.md:594`). At Purepu, in the look-ahead scan: 2019, 2020, 2022
  (`docs/HANDOVER.md:1313-1314`).
- **Near resolution limit (P1, P2, P4):** the measurement method's rule, applied to these discovery
  counts for information as `apps/api/src/scripts/reviewPack.ts:60` does: area under 28,000 m², or under
  100 water pixels, or ± above 20 % of the area (`apps/api/config/s2-method.json`). Here ± is 23.9 %
  (P1), 34.1 % (P2, also under 28,000 m²) and 25.2 % (P4); P3 is 18.3 % and is not labelled.
- **Gap years, shown as gaps:** the look-ahead body has no May–November water observation in 2021, and
  the full-scan body none in 2024. On every other date the site was obscured, frozen, partly frozen or
  not separable; neither scan holds an exact "no water" date (`docs/HANDOVER.md:1343`, `:1124`,
  `:1069-1070`).
- **The line on the timeline** is drawn at the end of 1 June 2023. The look-ahead scan used imagery
  through 2023-06-01 (`--end 2023-06-02`, an exclusive bound; §5.1), so P4 lies before the line.
- **Published, 2023 (Xu et al., EGUsphere preprint 2026):** the 2023 drainage is placed between 12 and
  15 July 2023 (`docs/HANDOVER.md:992`). Sachet's record still marks water at the site on 16 July 2023
  (§7.1), which may include a wet bed after drainage. The page states this in words and shows no area for
  that date; the difference is not resolved (`docs/HANDOVER.md:1148-1149`).
- **First reported impact** at Rasuwagadhi, 03:15 NPT on 8 July 2025, and the published range
  0.64–0.75 km² across three sources, are quoted from §5 (Background) and §6.3.

### 12.2 Imja Tsho slider chips (landing page)

Frame: 4.0 km × 2.0 km, the same for both chips. Lake `GL086925E27898N` (Imja Tsho; country field
"Nepal"), method `s2-mndwi-otsu@1.2.0`. The outline drawn is the stored water polygon
(`measurement_geometries`), not recomputed.

| # | Date | Measurement (Atlas `_id`) | Scene | Area (m²) | km² | ≈ whole pitches | On the page | Source |
|---|---|---|---|--:|--:|--:|---|---|
| I1 | 2019-10-10 | `6ab4d4a980ed811c4b5a445e` | `20191010T044709_20191010T045952_T45RVL` | 1,520,200 ± 90,800 | 1.52 ± 0.09 | 213 | exact | Atlas `measurements`, read 2 Oct 2026 |
| I2 | 2025-09-05 | `6ab4d81a80ed811c4b5a45d6` | `20250905T045231_20250905T045233_T45RVL` | 1,911,500 ± 140,000 | 1.91 ± 0.14 | 268 | exact | Atlas `measurements`, read 2 Oct 2026 |

- **Selection rule:** the first and the last of Imja Tsho's exact May–November areas whose stored cloud
  fraction and masked fractions (cloud, cloud shadow, snow/ice, terrain shadow) are all 0.000. Six of its
  52 exact May–November areas qualify: 2019-10-10, 2020-10-09, 2022-09-29, 2023-09-14, 2024-09-18 and
  2025-09-05 (Atlas, 2 Oct 2026).
- **Why 2019 and not earlier:** all 14 stored Imja Tsho areas from 2016–2018 are lower bounds; its first
  exact area is from 2019 (Atlas, 2 Oct 2026).
- **Two decimals:** the ± is about 0.1 km², and 1,911,500 m² sits exactly on a rounding boundary at
  three decimals.
- **No growth figure is derived from these two chips.** The growth rate the page quotes is §2.1
  (0.056 km² per year, 2017–2024; about 8 pitches a year, §8).

### 12.3 Purepu map and sources (map data and citations, not measurements)

- **River lines:** OpenStreetMap, every `waterway=river` way inside 28.20–28.47° N, 85.30–85.72° E, as mapped
  (13 ways; OSM data as of 2026-10-01T21:16:06Z; `apps/web/public/story/purepu-rivers.geojson`, built by
  `scripts/reference/build-purepu-rivers.mjs`). © OpenStreetMap contributors, ODbL 1.0. Nothing is selected,
  joined, extended or computed, and no flow path is derived.
- **River names shown** are OpenStreetMap's `name:en` tags: Bhote Koshi, Gyirong Zangbo, Kyirong Tsangpo,
  Langtang Khola, Lende Khola.
- **"About 19 km":** the nearest mapped river line (Lende Khola, way 248708069) is 19.2 km from the published
  lake point (28.402561° N, 85.646705° E; HI-RISK RHA CN1, `docs/HANDOVER.md:979`). OpenStreetMap maps no
  `waterway=river` between the glacier and the Lende Khola, so the map draws no river line at the lake itself.
  The page computes this distance from the saved file and says so.
- **Rasuwagadhi marker:** OpenStreetMap node 992955542 ("Rasuwa Gadhi", `place=hamlet`), 28.27777° N,
  85.37778° E. It lies 41 m from the coordinate in `docs/HANDOVER.md:1001`, which has no recorded source.
  No distance between the lake and Rasuwagadhi is printed on the page.
- **Sources cited on the Purepu page** (`docs/HANDOVER.md:980-997`): HI-RISK *Rapid Hazard Assessment Report
  CN1* (Qiao Liu, Amrit Thapa, Jakob Steiner; updated 9 July 2025); Xu et al., *Brief communication: Repeated
  supraglacial lake drainage from the Purepu Glacier system, central Himalaya*, EGUsphere preprint, 2026;
  Kathmandu Post, 11 July 2025.

---

## 13. Review system and coverage page (Phase 3, added 2 Oct 2026)

The review cards (Candidates page, Review queue, each lake's page) and the "Limits and coverage" page
(`/coverage`) show the numbers below. This section adds no measurement: every value is a stored rule value, a
count read from Atlas on 2 Oct 2026, or a figure already in a run report or in `docs/HANDOVER.md`.

**Conventions for this section**
- Counts the pages draw live from Atlas (tier counts, record outcomes, the lakes with no growth rate, the scan
  table) are given here with their value on 2 Oct 2026. The pages show whatever Atlas holds when they are
  opened, so those values will move as records are added.
- Every tier threshold is **provisional and uncalibrated**. A tier is High, Medium or Low with its reasons,
  never a percentage, and the two tiers are never blended into one value.
- **Review priority is never called "risk".** It orders a reviewer's attention and says nothing about whether
  or when a lake might drain. Growth alone never gives High (CLAUDE.md, Kahn et al. 2026).

### 13.1 The review queue (Imja test area)

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 13.1a | **40 candidates in the review queue** (35 at lakes GLO already maps, 5 not in GLO or Sachet's registry), all `STABLE_NEW` | What the Imja scan sent to human review on 2 Oct 2026 | Scan record `6abf186c8d08c0caa9a555e5` (`runs/discovery/imja-v050-queue.json`); body-by-body check against the 30 Sep report: `runs/discovery/imja-v050-queue-check.json`; `docs/HANDOVER.md:1598-1602` | The same 40 water bodies as the 30 Sep offline result (§4.3), now stored as review-queue entries, one per body, with 295 evidence observations | Yes | Being in the queue means waiting for a person, nothing more. 35 of the 40 are lakes GLO already maps |
| 13.1b | **5 review notes, dated 2 Oct 2026** (B115, B195, B206, B401, B416): snow or ice, not open water | The recorded review of the 5 candidates that neither GLO nor Sachet's registry maps | `docs/reviews/2026-10-02-imja-unmapped-candidates.json`; Atlas `reviews`, 5 records written 2026-10-02T02:58:59Z (`runs/discovery/imja-review-notes-written.json`); `docs/HANDOVER.md:1624-1628` | A reviewer (Kushal) checked the review-pack images by eye on 2 Oct 2026. Each note also carries the spectral finding of 30 Sep 2026 (§4.4), labelled separately | Yes: "A reviewer checked the images and the spectra, and all 5 were snow or ice, not open water" | A note is a record, not a decision: the 5 candidates stay under review. Two dates were checked for each. Sub-pixel water, or a frozen or slush-covered pond, cannot be excluded from spectra |

### 13.2 Review-card tiers (`review-tiers@0.1.0`)

Rule file `apps/api/config/review-tiers.json`; code `apps/api/src/analysis/reviewTiers.ts` (pure, unit-tested in
`apps/api/test/review-tiers.test.ts`). The API computes each card from stored data; the viewer only draws it.

**Measurement confidence** (how far the stored area record can be relied on). Four checks decide; the NDWI line
is shown and never counted. High = all four met. Low = the first not met, or fewer than two of the other
three. Medium = everything else.

| # | Number | What it means | Exact source | Caveat |
|---|---|---|---|---|
| 13.2a | **Exact areas in at least 3 different years, at least 3 in each** | Check 1, Observations: May–November open-water areas that are exact (not lower bounds) | `review-tiers.json` `confidence.minYearsWithExact` 3 (from `config/discovery.json` `stable.minYears`) and `minExactPerYear` 3 (from `config/growth.json` `minScenesPerSeasonYear`) | Partial ice cover and records marked invalid are not areas |
| 13.2b | **At least 4 qualifying years in the last 5 finished seasons; 0.01 km² per year; 2 % of the area per year** | Check 2, Trend: the growth rules can compute a rate, and its 95 % interval either excludes zero or is no wider (half-width) than the smallest rate the rules would flag | `config/growth.json` `sustainedMinYearsWithData` 4, `sustainedYears` 5, `sustainedMinAbsRateKm2` 0.01, `sustainedMinRelRatePerYear` 0.02 (rule set `growth-rules@1.4.0`) | No standard error is stored anywhere: the interval comes from resampling whole years. A stable, well-measured lake meets this check; "no trend" is not low confidence |
| 13.2c | **Fewer than half of the areas are lower bounds** | Check 3, Lower bounds | `review-tiers.json` `confidence.maxLowerBoundShare` 0.5 (from `config/growth.json` `minExactShare`) | — |
| 13.2d | **Water and land separated on at least half of the clear dates tried; floor 0.80** | Check 4, Separability: the share of clear May–November dates on which the water/land split succeeded, and the method's own separability floor shown beside the median score | `review-tiers.json` `confidence.minSeparableShare` 0.5 (new, decision D8, 2 Oct 2026); `config/s2-method.json` `thresholds.separabilityFloor` 0.8 | "At least half" is the literal reading of the maintainer's wording, not a calibrated value |
| 13.2e | **0.341** | The label on a candidate's NDWI open-water check: "weak" when every measured date is below it, "water-like" when every one is at or above it, "mixed" otherwise | `review-tiers.json` `ndwiDiagnostic.openWaterMin`: the lowest mean NDWI among the 19 reference lake observations the 30 Sep 2026 diagnostic classed as clear or turbid water (B118 on 2019-05-18; `docs/HANDOVER.md:803`, classes at `:854-858`) | A label on a diagnostic, not a rule: the diagnostic found no cut that separates the groups with a margin (`docs/HANDOVER.md:895-896`). Measured for 16 of the 40 candidates, 2 dates each; the other 24 read "not measured". It never changes a tier |

**Review priority** (how soon a person should look). Four inputs. "Not assessed", "cannot be assessed" and "not
enough history" never count as a no. High = growth significant and (large, or visible ice, or above its own
history). Medium = growth significant alone; or above its own history; or large with visible ice; or large with
growth that cannot be assessed. Low = everything else.

| # | Number | What it means | Exact source | Caveat |
|---|---|---|---|---|
| 13.2f | **Growth: significant** | A registry lake has an open flag under `growth-rules@1.4.0`; a candidate meets the same sustained-growth test on its stored series, or the scan labelled it `EMERGING` | `config/growth.json` (as 13.2b: at least 0.01 km² per year, at least 2 % per year, interval above zero); `config/discovery.json` `emerging` | For a candidate this is display only: no flag is raised or stored. **Growth is a change signal for review; it does not say which lake drains or when** |
| 13.2g | **Large: from 0.1 km²** | Size: the median exact area of the most recent year with exact areas | `review-tiers.json` `priority.largeMinAreaKm2` 0.1 (new, decision D8, 2 Oct 2026) | A round value chosen by the maintainer, not calibrated |
| 13.2h | **Visible ice within 150 m** | Glacier contact, scan candidates only: the scan's stored test (perennial snow/ice in at least 1 % of the ring within 150 m) | `config/discovery.json` `glacier.adjacencyM` 150, `minAdjacentShare` 0.01, `perennialIceShare` 0.8 | **Debris-covered ice is not detected** (§5.4), so the negative reads "no visible ice nearby (debris-covered ice is not detected)", never "no glacier contact". Not assessed for registry lakes: the inventory has no glacier field |
| 13.2i | **More than 10 % above the largest same-season area of earlier years; within 30 days of the same date; at least 5 earlier exact areas** | Own history, same season: the latest exact usable area against the lake's own earlier years, beyond both uncertainties | `config/growth.json` `jumpMinRelative` 0.1, `seasonWindowDays` 30, `minSeasonalBaseline` 5 | The growth rules' own sudden-increase comparison, without its confirmation by later observations; used on a card only, never to flag |

**Tier counts on 2 Oct 2026** (Atlas; drawn live on the pages; first read `docs/HANDOVER.md:1559`, read again
after the build with the same result):

| | High | Medium | Low |
|---|--:|--:|--:|
| Measurement confidence, 47 lakes | 17 | 19 | 11 |
| Measurement confidence, 40 candidates | 8 | 8 | 24 |
| Review priority, 47 lakes | 4 | 18 | 25 |
| Review priority, 40 candidates | 2 | 4 | 34 |

- Imja Tsho is High on both. All 5 candidates that neither GLO nor the registry maps are Low on both.
- The 4 High-priority lakes are the 4 with an open flag. The 18 Medium lakes are all "large lake; growth can't
  be assessed from the available clear images".
- **Not for the pitch:** these are counts of provisional tiers, not findings. Do not quote them as results.

### 13.3 "No growth rate under the 2021–2025 rule": 24 lakes, and why that is not the GLO comparison's 14

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 13.3a | **24 of 47 lakes have no growth rate under the 2021–2025 rule** | Lakes for which `growth-rules@1.4.0` cannot compute a rate today: fewer than 4 qualifying years among the last 5 finished May–November seasons (2021–2025) | Atlas, 2 Oct 2026, `GET /api/coverage` (`apps/api/src/services/coverage.service.ts`): 7 lakes whose every area is near the resolution limit, and 17 with fewer than 4 qualifying years (years with mostly lower bounds, with fewer than 3 usable areas, or with none) | For about half of the registry the stored record cannot say whether the lake is growing under the rule that raises flags | Yes, only with the words "under the 2021–2025 rule" | **Never shorten to "24 can't be computed"**, and never set beside the 14 of §3.3 without the windows. The cards and the coverage page always say "no growth rate under the 2021–2025 rule" |
| 13.3b | **24 = 14 + 10** | The 14 lakes of the GLO comparison (§3.3) have no rate in either window. 10 more have at least 4 qualifying years in the eight years 2017–2024 but fewer than 4 in the five years 2021–2025 | The 14: `apps/web/public/reference/glo-comparison.json` rows with verdict "insufficient Sachet years". The 24: Atlas, as 13.3a. All 14 are among the 24. The other 10: `GL085630E28162N`, `GL086371E28238N`, `GL086500E28033N`, `GL086612E27779N` (Lumding), `GL086917E27832N`, `GL086928E27850N`, `GL086958E27755N` (Chamlang), `GL087095E27829N`, `GL087563E28178N`, `GL088019E27928N` | Both use the same test for a qualifying year (at least 3 usable scenes, at least half of them exact) and the same minimum of 4 qualifying years. Only the window differs: the growth rule looks at the last five finished seasons, the comparison at eight years | Yes, as an explanation | The landing-page sentence "14 can't be computed yet" is about the GLO comparison (2017–2024) and stays true as written |

### 13.4 "Limits and coverage" page

The page's fixed facts come from `apps/web/public/reference/discovery-coverage.json`, built by
`scripts/reference/build-discovery-coverage.mjs` from run reports that already exist (each named in the file
with its SHA-256). `apps/api/test/discovery-coverage.test.ts` keeps the file and this section in step.

| # | Number | What it means | Exact source | Plain-language interpretation | Safe to quote publicly? | Caveat |
|---|---|---|---|---|---|---|
| 13.4a | **2 test areas; each a quarter-degree tile, about 25 × 28 km** | Everywhere Sachet has searched for unmapped water: tile `T86.75E27.75N` (Imja test area) and tile `T85.50E28.25N` (Purepu test area) | `apps/api/config/discovery.json` `tileSizeDeg` 0.25 ("about 25 × 28 km"); Atlas `discovery_scans`. Derived size at each tile's middle latitude, on a sphere of the Earth's mean radius: 24.6 × 27.8 km (Imja) and 24.5 × 27.8 km (Purepu) | Two small areas. Nothing else has been searched | Yes | **Never imply the region has been screened.** Only the Imja scan sent candidates to review; both Purepu scans were test runs and nothing from them is in the queue |
| 13.4b | **3,500 m and 5,850 m** | The scan looks only above 3,500 m, and does not follow water bodies whose mean elevation is above 5,850 m | `config/discovery.json` `minElevationM` 3500 (Copernicus DEM GLO-30) and `maxElevationM` 5850 | Lower and higher ground is not searched | Yes | The ceiling comes from one tile (the highest GLO lake there at 5,534 m plus a margin), as the config says |
| 13.4c | **0.01 km²** | The smallest water the scan treats as measurable (100 pixels at 10 m) | `config/discovery.json` `minAreaM2` 10000 | Smaller ponds are not followed | Yes | The recall figures use a different floor: GLO lakes larger than 0.028 km² (§4.1) |
| 13.4d | **May–November** | The only months that count for any decision, in the scan and in the lake measurements | `config/discovery.json` `decisionSeasonMonths` [5–11]; `config/timeseries.json` `seasonMonths` | December–April water is ice-covered extent and decides nothing | Yes | — |
| 13.4e | **33 of 46 re-found; 13 not; all 46 located** | GLO lakes larger than 0.028 km² in the Imja test area: located = a scan body lies at the lake; re-found = that body was flagged for review or is a registry lake | §4.1, §4.2; `runs/discovery/reclass-v050.json` `recall`; locating check of scan `6abf186c8d08c0caa9a555e5` (46 in tile, 46 found) | The scan put a body on every one of the 46, and for 13 of them it never observed open water there | Yes, with the version (`discovery-scan@0.5.0`) | "Located" is not "re-found": do not quote 46 of 46 as recall |
| 13.4f | **22 of 23 located; 1 not** | GLO lakes larger than 0.028 km² in the Purepu test area with a scan body at the lake | `runs/discovery/purepu-v050.json` `locatingCheck.glo` (scan `6abdff958131eaeaa9da9dc4`): in tile 23, found 22; not located `GLO_85.6141_28.39217` (0.03425 km², 5,287 m) | One known lake there was not found by the locating step at all | Yes, as "located" | **How many of the 22 were flagged for review has not been counted for this tile, so there is no Purepu recall figure.** Both Purepu scans were dry runs |

**The 13 GLO lakes not re-found in the Imja test area.** Areas are GLO's largest yearly area 2017–2024, in km² as
in the file and (in brackets) as the page prints them. Counts are dates out of the 633 used, for the scan body at
the lake's centre, under `discovery-scan@0.5.0` (`runs/discovery/reclass-v050.json`); which body lies at which
lake is from `runs/discovery/report-v040.json`. **The reason is the one recorded in `docs/HANDOVER.md` when the
scan was analysed; it is quoted, not derived.**

| GLO lake | Largest area, km² | Elevation, m | Body at its centre (removed as) | What the stored rows show | Recorded reason |
|---|---|--:|---|---|---|
| `GLO_86.93415_27.82376` | 0.07897 (0.079) | 5,173 | B71 (too small) | B71: 215 not separable, 140 frozen, 89 partly frozen, 189 obscured | Water and land could not be separated on its clear dates. `docs/HANDOVER.md:536-539` |
| `GLO_86.94233_27.79598` | 0.07632 (0.076) | 5,037 | B45 (not persistent) | B45: 2 lower-bound May–November water, 193 not separable, 116 frozen, 131 partly frozen, 191 obscured | Water and land could not be separated on its clear dates. `docs/HANDOVER.md:536-539` |
| `GLO_86.86355_27.75997` | 0.06862 (0.069) | 5,129 | B53 (only frozen) | B53: 3 December–April water (ice-covered extent), 111 not separable, 197 frozen, 65 partly frozen, 257 obscured | Water and land could not be separated on its clear dates. `docs/HANDOVER.md:536-539` |
| `GLO_86.89786_27.88618` | 0.05736 (0.057) | 5,121 | B50 (too small) | B50: 133 not separable, 103 frozen, 112 partly frozen, 285 obscured | Water and land could not be separated on its clear dates. `docs/HANDOVER.md:536-539` |
| `GLO_86.86723_27.91465` | 0.02963 (0.030) | 4,991 | B95 (too small) | B95: 230 not separable, 51 frozen, 128 partly frozen, 224 obscured | Water and land could not be separated on its clear dates. `docs/HANDOVER.md:536-539` |
| `GLO_86.89353_27.90669` | 0.06076 (0.061) | 4,949 | B6 (too small) | B6: 291 not separable, 35 frozen, 69 partly frozen, 238 obscured | Located only as part of one large merged body next to Imja Tsho, which has no water date. `docs/HANDOVER.md:540-541` |
| `GLO_86.90105_27.91115` | 0.05935 (0.059) | 4,975 | B6 (too small) | B6: 291 not separable, 35 frozen, 69 partly frozen, 238 obscured | Located only as part of one large merged body next to Imja Tsho, which has no water date. `docs/HANDOVER.md:540-541` |
| `GLO_86.90625_27.90963` | 0.03203 (0.032) | 5,004 | B6 (too small) | B6: 291 not separable, 35 frozen, 69 partly frozen, 238 obscured | Located only as part of one large merged body next to Imja Tsho, which has no water date. `docs/HANDOVER.md:540-541` |
| `GLO_86.95857_27.83629` | 0.04611 (0.046) | 5,503 | B22 (not persistent), B65 (not persistent) | B22: 1 exact May–November water, 407 frozen, 8 partly frozen, 217 obscured; B65: 1 lower-bound May–November water, 2 not separable, 323 frozen, 85 partly frozen, 222 obscured | Frozen on almost every clear date. `docs/HANDOVER.md:542` |
| `GLO_86.82226_27.95` | 0.06341 (0.063) | 4,918 | B23 (too small) | B23: 262 not separable, 28 frozen, 144 partly frozen, 199 obscured | An earlier match rested on land counted as water. Under the current zone and threshold floor, the body it was matched through has no water date. `docs/HANDOVER.md:532-535, 543` |
| `GLO_86.81678_27.94078` | 0.06117 (0.061) | 4,925 | B23 (too small), B58 (only frozen) | B23: 262 not separable, 28 frozen, 144 partly frozen, 199 obscured; B58: 1 December–April water (ice-covered extent), 231 not separable, 37 frozen, 167 partly frozen, 197 obscured | An earlier match rested on land counted as water. Under the current zone and threshold floor, the body it was matched through has no water date. `docs/HANDOVER.md:532-535, 543` |
| `GLO_86.84394_27.88666` | 0.03642 (0.036) | 4,670 | B79 (too small) | B79: 270 not separable, 33 frozen, 106 partly frozen, 224 obscured | An earlier match rested on land counted as water. Under the current zone and threshold floor, the body it was matched through has no water date. `docs/HANDOVER.md:532-535, 543` |
| `GLO_86.79328_27.89079` | 0.03733 (0.037) | 5,153 | B108 (only frozen) | B108: 14 December–April water (ice-covered extent), 105 not separable, 105 frozen, 75 partly frozen, 334 obscured | Its only water-like dates are in December–April, when the lake is ice-covered. No May–November date is clear, unfrozen and separable. `docs/HANDOVER.md:694-699` |

- 5 + 3 + 1 + 3 + 1 = 13, as §4.2.
- "Removed as" is the scan's own filter name for the body: *too small* here means no water date at all, *not
  persistent* means water in fewer than 3 years, *only frozen* means water only in December–April.
- The separability reason was recorded under the 0.4.0 rules; the counts are the 0.5.0 ones. Under 0.5.0, B45's
  two water dates are lower bounds and B53's three are in December–April, so neither has an exact May–November
  water date.

**The scan table on 2 Oct 2026** (Atlas `discovery_scans`, the most recent complete scan of each tile; drawn
live on the page):

| Test area | Scan | Imagery | Dates used | Bodies followed | Flagged by the rules | Not in GLO or the registry | In the review queue |
|---|---|---|--:|--:|--:|--:|--:|
| Imja, `T86.75E27.75N` | `6abf186c8d08c0caa9a555e5` | 2016-01-01 to 2026-09-29 | 633 of 637 | 514 | 40 | 5 | 40 |
| Purepu, `T85.50E28.25N` | `6abdff958131eaeaa9da9dc4` (dry run) | 2016-01-01 to 2025-07-08 | 980 of 1,030 | 624 | 66 | 24 | 0 |

- The Purepu scan's 66 and 24 are in `docs/HANDOVER.md:1038`. **None of the 24 has been reviewed**, so nothing
  may be said about them beyond "flagged by the rules in a test run".
- "Dates used" leaves out dates whose granule is at least 95 % cloudy (`config/discovery.json`
  `sceneCloudyMax`).

**Stored record outcomes on 2 Oct 2026** (Atlas `measurements`, method `s2-mndwi-otsu@1.2.0`, 37,004 records;
the one record marked invalid is left out, which is why this is one fewer than the 37,005 of §1.2; drawn live on
the page):

| Outcome | Records |
|---|--:|
| Exact area | 3,614 |
| Lower bound (part of the shoreline hidden) | 1,326 |
| Lower bound, partial ice cover (not open-water extent) | 531 |
| No clear observation: cloud | 11,162 |
| No clear observation: scene almost entirely cloudy, not attempted | 1,650 |
| No clear observation: lake ice | 1,402 |
| No clear observation: terrain shadow | 50 |
| No clear observation: no data | 4 |
| Water and land not separable | 1,687 |
| Scene does not cover the whole search region | 131 |
| Outside May–November, not attempted | 15,447 |

- 3,614 + 1,326 + 531 = 5,471 measured areas, as §1.2. The 11 rows add up to 37,004.

### 13.5 Read-only mode (no number for the pitch)

- The API refuses every request that is not a read unless it carries the review password
  (`apps/api/src/http/reviewGuard.ts`). The password is the `REVIEW_PASSWORD` variable in `apps/api/.env`, at
  least 8 characters; while it is unset every action is refused. After 10 wrong passwords in one minute from one
  address, further tries are refused for that minute.
- The viewer holds the password in memory only: it is not in the viewer's code or in browser storage, and it is
  gone on reload.
- **Never describe this as user accounts or as access control for the data.** It is one shared password that
  keeps the public view read-only. Every stored value stays readable by anyone who can reach the viewer.
