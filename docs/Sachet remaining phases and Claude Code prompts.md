# Sachet: remaining phases and Claude Code prompts

Sep 30, 2026 · @Kushal

## Overview

**Sachet in one sentence:** a satellite-based monitoring system that turns repeated Sentinel-2 observations of Himalayan glacial lakes into measured water-area histories, and screens selected areas for candidate water bodies that a human reviews.

**What Sachet demonstrably does today** (cite exact figures from `docs/pitch-numbers.md` once 7c is done):

- Measures the water area of Nepal's 47 identified glacial lakes from every available clear Sentinel-2 observation since 2016, with an uncertainty (±) and lower bounds where part of a lake is hidden.
- Validates against a known lake: Imja Tsho growth of 0.056 km²/yr vs 0.055 km²/yr in the GLO reference.
- Searches two test tiles (Imja, Purepu) for candidate water bodies; in the Imja tile it re-finds 33 of the 46 GLO lakes over 0.028 km².
- Classifies candidates with fixed, documented rules (STABLE\_NEW for persistence, EMERGING for growth), frozen as `discovery-scan@0.5.0`.
- Analyses its own false positives: all 5 unmapped Imja candidates were reviewed as snow or ice, not open water.
- Passes a historical look-ahead test: using only imagery available by 1 June 2023, it flagged the Purepu site (source of the July 2025 Bhotekoshi flood) as STABLE\_NEW on 2 May 2022. Its growth label (EMERGING) did not fire, because the glacier is debris-covered.
- Puts a human reviewer between every flag and any conclusion. It uses no AI or machine learning.

**What Sachet does not do yet**

- No flood prediction, timing forecast or early warning.
- Not continuous: optical images miss cloudy periods; revisit is roughly every 5 days at best.
- No radar (Sentinel-1), no downstream flow-path analysis, no flood-impact mapping.
- Discovery covers only two tiles; the classifier is not designed for supraglacial lakes on debris-covered glaciers.
- No scheduled runs or login yet.

**The 3-minute story**

1. **Problem:** remote Himalayan glacial lakes are hard to observe consistently over many years.
2. **Idea:** Sachet turns repeated satellite observations into measurable water-area histories and candidate changes.
3. **Proof:** Imja validation (measurement against a known lake); the Purepu historical look-ahead; the snow/ice candidates that show why review matters.
4. **Limitation:** clouds, snow and ice, and glacier-associated water make automated interpretation hard.
5. **Extension:** downstream flow-path screening connects a changing lake to the landscape below it; Sentinel-1 and flood-impact mapping address other gaps.
6. **Vision:** a practical satellite-based monitoring workflow for changing Himalayan water bodies and their downstream context. A direction, not a current claim.

**Priorities**

| Tier | Steps |
| --- | --- |
| Done | 7a Purepu backtest report, 7b cleanup, 7c pitch numbers |
| Must have | 8a, 8b, 9b, 11a, 11b, 11c, 11d |
| High value | 9a, 9c, 10A flow-path screening, 10B Sentinel-1 pilot |
| Optional | 8c, 9d, 10C flood-impact assessment, 10D open data, 10E Gokyo, 10F weekly digest |
| Only if justified by results | 10G debris-covered glacier adjacency experiment |

**Recommended execution order:** 0 (working rules) → 7c → 8a → 8b → 9a → 9b → 9c → 11a → 10A → 10B → 11b → 11c → 11d. Optional steps only after 11b, if time remains. 9d before sharing the site with anyone.

## Step 0: Working rules (run once)

The shared rules go into `CLAUDE.md` once, so every later prompt stays short and only says what is specific to that step.

**Expected output:** a short "Working rules" section in `CLAUDE.md`, shown to you before it is committed.

**Quick check:** the rules say nothing new about method or thresholds; they only govern how work is done and described.

```
Read CLAUDE.md and docs/HANDOVER.md. Add a short section "Working rules
for the remaining phases" to CLAUDE.md, with exactly these rules:
1. Read CLAUDE.md and docs/HANDOVER.md before any work.
2. Inspect the existing repository before proposing an implementation.
3. discovery-scan@0.5.0 and the measurement method s2-mndwi-otsu@1.2.0
   stay frozen. Experiments live in separate code paths and are labelled
   "experiment" everywhere they appear.
4. Before any Earth Engine, external API or long-running work: estimate
   requests, runtime, storage and dependencies, then stop and wait for
   approval.
5. Every number shown or written must come from Atlas, a run report or a
   cited source; never invent or round beyond what the source supports.
6. Wording: never "AI", "predict", "forecast", "early warning",
   "continuous monitoring", "dangerous lakes", "at risk" or "will flood".
   Use "identified glacial lakes", "every available clear Sentinel-2
   observation", "historical look-ahead", "candidate change requiring
   review", "features near the estimated flow path".
7. Run typecheck and tests after code changes.
8. Update docs/HANDOVER.md.
9. Do not commit or push unless the prompt says so or I approve.
Show me the section, then commit and push it.
```

## Phase 7: Purepu evidence

### 7a. Purepu backtest report: done

Commits 860244e (2025 cut-off, B15) and 17d92ca (2023 look-ahead, B75, scan 6abe0a00e8375e039ee386aa). Details in `docs/HANDOVER.md`, Phase 6.

### 7b. Cleanup and storage: done

Worktree removed and review-pack tool committed (339b74b). The 2023 look-ahead recreated the worktree; remove it again in 7c. Atlas was at about 348 MB of 512 MB after the look-ahead run.

### 7c. Pitch numbers (must have)

**Objective:** one evidence sheet with every number you may quote, each traced to its source.

**Why it matters:** every page and every pitch sentence is checked against this file; one wrong number in front of an expert undoes the rest.

**Expected output:** `docs/pitch-numbers.md` with, per number: value, meaning, exact source, plain-language version, safe to quote (yes/no), caveat. Plus a "Never claim" list, the final pitch sentences, and a list of anything not verified.

**Quick check:** read it aloud. Each sentence should be one you would defend to an ICIMOD scientist.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules.
1. If .worktrees/aa4d1a4 exists and is clean at aa4d1a4, remove it;
   if not clean, stop and report.
2. Write docs/pitch-numbers.md. For every number: value, meaning, exact
   source (scan ID, run report, Atlas query, published source), a
   plain-language version (football pitches at 7,140 m², labelled
   approximate), safe to quote (yes/no), caveat. Retrieve and verify:
   lakes monitored, years of Sentinel-2 data, Imja validation (0.057 vs
   0.055 km²/yr), Imja discovery recall (33 of 46), the 5 Imja unmapped
   candidates reviewed as snow/ice, the Purepu look-ahead (B75
   STABLE_NEW 2022-05-02, imagery to 2023-06-01, scan
   6abe0a00e8375e039ee386aa, lead time to first reported impact), the
   2023 and 2025 Purepu areas with dates (state which run each comes
   from), Sachet's area vs published area with the published source, and
   why EMERGING did not fire. Keep the B75 footprint look-ahead caveat.
3. "Never claim": continuous monitoring; early warning; "Sachet
   warned of/predicted the flood"; the 2026 Rasuwa avalanche; new lakes
   found in Imja; Sachet's area as the published area; timing, flood
   extent or depth; AI.
4. Final pitch sentences (under 40 words each, plain language) for
   Purepu, Imja validation and discovery recall.
5. List anything you could not verify and what you left out.
Commit, push, and copy the file to my clipboard.
```

## Phase 8: Story

### 8a. Purepu case study page (must have)

**Objective:** one page that shows, with real images, what happened at Purepu and what Sachet recorded.

**Why it matters:** a real event and place in Nepal make the system concrete; this is the page judges remember.

**Expected output:** first a layout and wording proposal; after approval, the page with desktop and phone screenshots.

**Quick check:** a friend with no geospatial background can say in one minute what Sachet saw, and what it did not do.

```
Read CLAUDE.md, docs/HANDOVER.md and docs/pitch-numbers.md; follow the
Working rules. D4, the Purepu case study page, for judges with no
geospatial background:
- An image timeline of real Sentinel-2 chips (natural colour, Sachet's
  outline drawn, date under each): the site in 2019–2022, the 2023 lake,
  the 2025 lake forming and growing, and after the event.
- Area at each step in km² with ±, plus approximate football pitches;
  Sachet's measured area kept separate from published figures.
- A map: the lake site, the Bhotekoshi, Rasuwagadhi.
- "What Sachet recorded": STABLE_NEW on 2 May 2022 in a historical
  look-ahead using imagery to 1 June 2023 (with the footprint caveat), and
  why EMERGING did not fire. State plainly: a historical persistence
  signal, not a flood forecast or warning.
- Sources cited (HI-RISK RHA report, Xu et al., Kathmandu Post).
All numbers only from docs/pitch-numbers.md. Propose layout and exact
wording first and wait for my approval; then build, screenshot (desktop
and phone), typecheck, test, update HANDOVER.md, and wait for my approval
to commit.
```

### 8b. Landing page (must have)

**Objective:** a first page that explains Sachet in 30 seconds without overpromising.

**Why it matters:** judges decide in the first minute whether to pay attention.

**Expected output:** proposal, then the page with screenshots.

**Quick check:** the purpose sentence is accurate word for word against "What Sachet demonstrably does today".

```
Read CLAUDE.md, docs/HANDOVER.md and docs/pitch-numbers.md; follow the
Working rules. Landing page:
- Purpose: "Sachet re-measures Nepal's 47 identified glacial lakes using
  available clear Sentinel-2 imagery and tracks how their observed water
  area changes over time." Then, separately: selected areas can also be
  searched for previously unmapped candidate water bodies, which a human
  reviews.
- A map of the 47 lakes (Nepal and Tibet visible), linking to lake pages.
- An Imja Tsho before/after slider from two clear images, outline drawn,
  dates and areas from Atlas.
- Three plain-language facts, only from docs/pitch-numbers.md.
- Links to the Purepu case study and to "Limits and coverage".
Propose layout and wording first; wait for approval; then build,
screenshot, typecheck, test, update HANDOVER.md, and wait for my approval
to commit.
```

### 8c. Plain language and Nepali (optional)

**Objective:** every technical term explained in one plain sentence; key pages in Nepali.

**Why it matters:** the real users would be DHM and district offices; Nepali judges notice.

**Expected output:** a term list with explanations and Nepali drafts, then the implementation.

**Quick check:** a Nepali speaker reads the Nepali text and finds it natural.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. List every
technical term the viewer shows (e.g. MNDWI, Otsu, Sentinel-2, lower
bound, uncertainty, separability, STABLE_NEW, EMERGING), with a one-
sentence plain explanation and a draft Nepali translation (keep English
where no common Nepali word exists). Wait for my approval; then add hover
explanations, approximate football-pitch equivalents next to areas, and a
Nepali toggle for the landing page, the Purepu page and lake page
headings. Screenshot, typecheck, test, update HANDOVER.md; wait for my
approval to commit.
```

## Phase 9: Trust and review

This phase answers the question every judge asks: "What if the satellite is wrong?"

### 9a. Send the Imja candidates to the review queue (high value)

**Objective:** real candidates in the queue, carrying the snow/ice findings as review notes.

**Why it matters:** 9b needs real data; the snow/ice notes show review working.

**Expected output:** an estimate; after approval, the candidates in Atlas matching the 0.5.0 reclassification report, with notes on the 5 unmapped ones.

**Quick check:** candidate count and labels match the reclassification report exactly.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Send the
Imja discovery candidates (0.5.0 classification of the 0.4.0 scan) to the
review queue: rerun the scan without --dry-run, same --end 2026-09-29,
reusing stored rows. Estimate Earth Engine requests and Atlas growth first
and wait for approval. Record the by-eye and spectral findings as review
notes on the 5 unmapped candidates (snow/ice, not open water). Confirm
Atlas matches the reclassification report. Update HANDOVER.md; wait for
my approval to commit.
```

### 9b. Review actions, confidence and priority (must have)

**Objective:** a reviewer can act on each candidate, and each card shows how reliable the measurement is and how urgently it needs a look.

**Why it matters:** it turns "the satellite might be wrong" into a visible, accountable process.

**Expected output:** a rules and card proposal; after approval, the working queue with screenshots.

**Quick check:** a snow/ice candidate shows low confidence and a weak open-water check; Imja shows high confidence.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. D1, review
queue:
- Actions: confirm, dismiss (with reason), needs more data; each recorded
  with reviewer and time; evidence never deleted.
- Measurement confidence: High/Medium/Low (never a percentage) with its
  reasons, from stored fields: exact May–November observations and years,
  trend slope vs its standard error, share of lower bounds, separability,
  and the NDWI open-water check (diagnostic, decides nothing).
- Review priority: High/Medium/Low with reasons: growth significance,
  size, glacier contact, growth against the lake's own history in the same
  season. Label it "review priority", never "risk".
- Show the last clear observation and the gap since.
Inspect the stored fields first. Propose exact rules and a card design,
including text mock-ups for Imja and one snow/ice candidate; wait for my
approval; then build, screenshot, typecheck, test, update HANDOVER.md; wait
for my approval to commit.
```

### 9c. Candidates and coverage pages (high value)

**Objective:** show every candidate, and show honestly what Sachet covers and cannot see.

**Why it matters:** visible limits build more trust than a perfect-looking map.

**Expected output:** proposals, then two pages with screenshots.

**Quick check:** the coverage page names both scanned tiles and at least one lake Sachet could not observe as open water, with the reason.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules.
- D2 candidates page: every candidate with its card, filters (unmapped /
  known, reviewed / not), and a plain note that candidates are screening
  results a human reviews, with the Imja snow/ice example.
- D3 "Limits and coverage" page: scanned tiles (Imja, Purepu), what is
  not covered, known lakes Sachet could not observe as open water (with
  reasons), cloud and winter-ice gaps, and the debris-covered glacier
  limitation found at Purepu.
Propose layouts first; wait for approval; then build, screenshot,
typecheck, test, update HANDOVER.md; wait for my approval to commit.
```

### 9d. Read-only protection (optional; required before sharing)

**Objective:** anyone with the link can view; only you can act.

**Why it matters:** there is no login, so review buttons would otherwise be open to anyone.

**Expected output:** read-only by default; actions need a password from `.env`.

**Quick check:** in a private browser window, every action button is disabled.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Add a
read-only mode, on by default: review actions need a password set in .env
(never committed); without it the viewer is view-only. Test both modes,
typecheck, update HANDOVER.md; wait for my approval to commit.
```

## Phase 10: Extensions

Every extension is an experiment, kept separate from the frozen discovery and measurement methods, and labelled "experiment" wherever it appears.

### 10A. Downstream flow-path and exposure screening (high value)

**Objective:** connect a changing water body to the landscape below it: an estimated flow path and the features near it.

**Why it matters:** it gives a changing lake its human context, without claiming who will flood.

**Expected output:** a method and cost proposal; after approval, a Purepu-only result: path, features with distances, on the map.

**Quick check:** the estimated path approximately follows the Bhotekoshi corridor toward Rasuwagadhi. If not, the method needs investigation, not manual adjustment.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules.
Experiment 10A: downstream flow-path and exposure screening, Purepu only.
1. Inspect the repository, then propose: how to estimate the lake outlet;
   which DEM and flow method derives an approximate downhill path; a fixed
   length (e.g. 50 km); which OpenStreetMap features (settlements, roads,
   bridges, hydropower) within a fixed distance of the path; data sources,
   licences, Earth Engine/API requests, runtime and storage. Wait for
   approval.
2. After approval: compute the path, list features near it with their
   distance to the path, and show both on the Purepu map.
3. Every place it appears must state: "This is a terrain-based
   flow-path screening, not a flood-extent or flood-prediction model."
   Use "estimated flow path" and "features near the estimated flow path";
   never "at risk", "will flood" or "flood zone".
4. Sanity check: does the path approximately follow the Bhotekoshi toward
   Rasuwagadhi? Report it either way; do not adjust the path by hand.
Typecheck, test, update HANDOVER.md; wait for my approval to commit.
Extending to other lakes is a separate decision.
```

### 10B. Sentinel-1 radar pilot (high value)

**Objective:** test whether radar measures lake area during monsoon months, when optical images are cloud-covered.

**Why it matters:** it addresses the main limitation judges will ask about: clouds.

**Expected output:** an estimate; after approval, an agreement report for 2–3 lakes and one chart of optical gaps filled by radar.

**Quick check:** if radar and optical disagree badly where both are clear, it stays an experiment and appears in the pitch only as a next step.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules.
Experiment 10B: Sentinel-1 radar pilot on 2–3 identified glacial lakes
including Imja. Propose the method (Sentinel-1 GRD backscatter water
mapping) and estimate requests, runtime and storage; wait for approval.
Then measure areas for June–September where Sentinel-2 has gaps, compare
with Sentinel-2 on dates where both are clear, report agreement and known
steep-terrain problems (layover, shadow), and make one chart. Store results
separately from production measurements. Update HANDOVER.md; wait for my
approval to commit.
```

### 10C. Flood-impact assessment (optional, future)

**Objective:** a written design for a separate flood-mapping capability: pre-event imagery → event and post-event imagery → water-change/inundation mapping → affected infrastructure and land.

**Why it matters:** it shows the logical next capability without claiming it exists.

**Expected output:** a design note only; no code.

**Quick check:** the note says plainly that this is not part of Sachet's demonstrated lake-monitoring system.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Write
docs/proposals/flood-impact-assessment.md, a design note only, no code:
workflow (pre-event imagery -> event/post-event imagery -> water-change
and inundation mapping -> affected infrastructure and land), candidate
data (Sentinel-1, Sentinel-2), how it could be tested on the July 2025
Bhotekoshi event, costs, and limits. State at the top that this is a
separate, future flood-mapping capability, not part of Sachet's
demonstrated system. Wait for my approval to commit.
```

### 10D. Open-data export (optional)

**Objective:** every lake's area history downloadable with provenance and a licence.

**Why it matters:** cheap, and it matches the call to share satellite data across borders.

**Expected output:** working CSV and GeoJSON downloads.

**Quick check:** each downloaded row carries date, area, ±, lower-bound flag and method version.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Add a
download page and API endpoint with each identified glacial lake's area
history (date, area, ±, lower-bound flag, method version, scene IDs) as
CSV and GeoJSON, with a licence and citation line. Test downloads,
typecheck, update HANDOVER.md; wait for my approval to commit.
```

### 10E. Gokyo validation (optional; only if storage and time permit)

**Objective:** a second discovery-recall test on a well-known area, with frozen settings.

**Why it matters:** a recognisable place, and a recall figure from a second tile.

**Expected output:** an estimate; after approval, recall of known GLO lakes in that tile.

**Quick check:** projected Atlas stays under about 450 MB of 512 MB; otherwise skip.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Estimate a
frozen discovery-scan@0.5.0 dry run on the tile containing Gokyo
(27.975583, 86.680639): requests, runtime, Atlas growth. Wait for
approval. Then report recall of known GLO lakes in that tile and the
candidates with NDWI diagnostics. Update HANDOVER.md; wait for my
approval to commit.
```

### 10F. Weekly review digest (optional, lower priority)

**Objective:** a weekly summary for reviewers of what needs review.

**Why it matters:** shows how Sachet would fit an office routine.

**Expected output:** a sample digest; nothing is sent.

**Quick check:** it goes to reviewers only and uses "candidate change requiring review".

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Generate a
sample weekly digest for reviewers (not the public), in English and
Nepali, from Atlas: candidates needing review, review-priority tiers with
reasons, last clear observation. One command, HTML output. Do not set up
sending. Wait for my approval to commit.
```

### 10G. Debris-covered glacier adjacency experiment (only if justified)

Justified by the Purepu result: EMERGING was blocked only by glacier adjacency, because visible ice is missing where the glacier is debris-covered. This replaces the earlier "rapid-formation rule" idea, which the results did not support.

**Objective:** test glacier adjacency from a glacier inventory outline (e.g. RGI) instead of visible ice pixels.

**Why it matters:** it addresses the specific limitation found, on physical grounds, not by tuning to one lake.

**Expected output:** an offline comparison on the Imja tile; no production change.

**Quick check:** the report labels it as developed after the Purepu backtest and does not use Purepu as evidence that it works.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules.
Experiment 10G, developed AFTER the Purepu backtest: glacier adjacency
from a glacier inventory outline (e.g. RGI, which maps debris-covered
glaciers) instead of visible ice pixels. Propose the data source, licence
and cost; wait for approval. Then test offline on the stored Imja rows:
how many EMERGING labels change, recall of 46, new unmapped candidates.
Do not change discovery-scan@0.5.0 and do not cite Purepu as validation.
Report and wait.
```

## Phase 11: Polish and pitch

### 11a. Polish (must have)

**Objective:** every page uses precise wording and every number matches `docs/pitch-numbers.md`.

**Why it matters:** one overclaim or mismatched number costs more trust than any feature gains.

**Expected output:** a change list; after approval, the updated site with screenshots.

**Quick check:** a search of the viewer finds none of the banned words from the Working rules.

```
Read CLAUDE.md, docs/HANDOVER.md and docs/pitch-numbers.md; follow the
Working rules. Polish the viewer:
- Search all user-facing text for the banned words and replace them with
  the precise wording from the Working rules.
- Methods page, in plain words: how ± is calculated, when a change counts
  as significant (larger than its uncertainty and sustained), the
  May–November season rule and why (winter ice), the Imja validation.
- Check every number on every page against Atlas and pitch-numbers.md.
List all changes first; wait for approval; then apply, screenshot,
typecheck, test, update HANDOVER.md; wait for my approval to commit.
```

### 11b. Judge walkthrough (must have)

**Objective:** find what would confuse or mislead a non-expert judge, before a judge does.

**Why it matters:** you are too close to the project to see its confusing parts.

**Expected output:** a ranked problem list with screenshots.

**Quick check:** each item says which page, what is wrong, and how much it would hurt in a 3-minute demo.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Walk
through the viewer page by page as a judge with no geospatial background,
with screenshots. List every bug, confusing label, unexplained term and
unsupported claim, ranked by how much it would hurt in a 3-minute demo.
Fix nothing until I approve items.
```

### 11c. README and pitch script (must have)

**Objective:** a judge-friendly README and a timed 3-minute script with honest answers to hard questions.

**Why it matters:** the script carries the story from the Overview; the Q&A prepares you for sceptical judges.

**Expected output:** `README.md` and `docs/pitch-script.md`.

**Quick check:** every claim in the script appears in `docs/pitch-numbers.md`.

```
Read CLAUDE.md, docs/HANDOVER.md and docs/pitch-numbers.md; follow the
Working rules. Write:
1. README.md for judges: what Sachet is (one plain paragraph), what it
   demonstrably does today, what it does not do yet, screenshots, how it
   works (short), limits, how to run it.
2. docs/pitch-script.md: 3 minutes in this order: problem, idea, proof
   (Imja validation, Purepu look-ahead, snow/ice candidates caught by
   review), limitation, extension, vision (stated as a direction, not a
   current capability). Mark which page to show at each moment. Then the
   10 hardest questions judges might ask, each with a short honest answer
   from pitch-numbers.md.
Wait for my approval to commit.
```

### 11d. Human testing, video and rehearsal (must have, by you)

- [ ] **Non-expert test:** a friend with no geospatial background explains Sachet back in two sentences after the demo.
- [ ] **Backup demo video** following the script, in case Wi-Fi or the laptop fails on the day.
- [ ] **Rehearse** the 3 minutes at least 5 times, and the Q&A with a teammate playing a sceptical judge.
- [ ] **Outreach emails** with the Purepu look-ahead as the hook: James Pope, Milan Arjel, Mohan B. Chand, Basanta Raj Shrestha.

## What I removed or de-emphasized

| Changed | Why |
| --- | --- |
| "Who is at risk?" became "Downstream flow-path and exposure screening" | A DEM flow path shows where water would tend to go, not who would flood. "At risk" overclaims. |
| E4 "for all 47 lakes" became Purepu only | One verifiable case with a sanity check comes before scaling. |
| "Nepal's official list of dangerous glacial lakes is based on 2015 images" | "Dangerous" and the 2015 claim were not sourced in the repository; the new purpose sentence describes only what Sachet does. |
| "What Sachet would have shown" became "What Sachet recorded" | Describes the historical look-ahead result, not a counterfactual warning. |
| Rapid-formation rule replaced by 10G (debris-covered glacier adjacency) | Purepu was flagged and its growth conditions were met; only glacier adjacency blocked EMERGING. The old idea addressed a problem the results did not show. |
| Flood-impact assessment added only as a design note (10C) | It is a separate capability; a note shows the direction without implying it exists. |
| Repeated instructions removed from every prompt | They now live once in CLAUDE.md (Step 0), so prompts carry only what is specific. |
| "Risk" wording in review cards | "Review priority" says what the tier is for without implying hazard probability. |
| Weekly digest, Gokyo and open data moved to optional | Useful, but none is needed for the core story. |
| Hidden-shoreline upper bound dropped | Technically interesting but invisible to judges. |
| 7a and 7b marked done | Both are complete (860244e, 17d92ca, 339b74b), so they are no longer tasks. |
