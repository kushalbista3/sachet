# Sachet: roadmap in five phases

Oct 1, 2026 · @Karan

## How to use this plan

Five phase prompts and one extras prompt replace the 18 prompts left in the 30 September roadmap. Each prompt is longer and more detailed, with **STOP** points where Claude Code shows you its work and waits.

- **Before Phase 1:** export this doc as Markdown and save it as `docs/roadmap.md`. It replaces the old roadmap, `docs/Sachet remaining phases and Claude Code prompts.md`, which Phase 1 removes. Phase 1 commits both changes.
- **One phase, one session.** Paste each phase prompt into a fresh Claude Code session. The exception is Phase 1, which goes into the same session as the setup check.
- **At each STOP,** Claude Code shows you a proposal, an estimate or screenshots, then waits. Reply "approved, continue", or say what to change.
- **If a session ends mid-phase** (crash, full context, laptop closed), start a new one with: `Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Continue Phase N from the last completed STOP.` This works because Claude Code updates `docs/HANDOVER.md` at every STOP.
- **Model:** Opus for proposals, analysis and building. Switch to Sonnet while waiting on long Earth Engine runs or for routine checks.
- **Bring STOP results to the chat** before approving anything expensive, and anything that will appear in the pitch. Claude Code copies each STOP report to your clipboard (Working rule 14), so you can paste it straight in.
- **If a quick check fails,** stop there. Don't approve the next STOP just to keep moving.

## Where things stand

The measurement engine, registry histories, Imja validation, discovery 0.5.0 on the Imja tile, the Purepu backtest with its look-ahead check, and `docs/pitch-numbers.md` are done. Phase 1 is committed: Working rules, fact check, pitch-number corrections and the Windows test fix. The setup check on the Windows laptop is done; five fixes remain before Phase 1.

- **Done:** 7a Purepu backtest (860244e, 17d92ca), 7b cleanup (339b74b), 7c pitch numbers, and the setup check (1 October).
- **Setup check result:** git clean at 96883f8; typecheck passes; Earth Engine connects; Atlas at 347.6 MB of 512 MB with 47 lakes; `runs/` 2,760 files, `data/` 11, `backups/` 11, with backup checksums matching HANDOVER.md.
- **Open question:** the pitch date. It decides whether Phase 4 fits before Phase 5.

**Before Phase 1** (yours, about 30 minutes):

- [ ] Set this repo's git author to your name and GitHub email, and make sure the GitHub login on this laptop is yours. Commits currently show as karanDevX11.
- [ ] Install Node 24 LTS (the Mac's version), then rerun `npm ci`. Angular refuses to run on Node 22.13.0.
- [ ] Put Atlas's standard (non-SRV) connection string in `apps/api/.env`. The router's DNS can't answer the lookup the `mongodb+srv://` string needs.
- [ ] Move the Earth Engine key out of Downloads into a permanent folder outside the repo, and update `EE_SERVICE_ACCOUNT_KEY_PATH` with forward slashes.
- [ ] On the old Mac, check the file counts match: `runs/` 2,760, `data/` 11, `backups/` 11. Keep the Mac untouched until they do.

Phase 1 fixes the last setup issue: `npm test` doesn't run on Windows as committed.

## What Sachet does today, and what it doesn't yet

These two lists are the reference for every page, the README and the pitch. Exact figures come only from `docs/pitch-numbers.md`.

**Does today**

- Measures the water area of 47 identified glacial lakes from the ICIMOD inventory (21 in Nepal, 25 in the Tibet Autonomous Region of China, 1 in India) from every available clear May–November Sentinel-2 observation. Each area comes with an uncertainty (±), and a lower bound where part of the lake is hidden. Stored areas run from October 2015 to September 2026, thin before 2019.
- Matches an independent reference at a known lake: Imja Tsho grows 0.056 km²/yr in Sachet against 0.055 km²/yr in GLO (2017–2024).
- Across all 47 lakes, its growth rates agree with GLO for 32, differ for 1 (Tsho Rolpa) and can't be computed for 14.
- Searches two test tiles (Imja, Purepu) for candidate water bodies. In the Imja tile it re-finds 33 of the 46 GLO lakes over 0.028 km².
- Classifies candidates with fixed, documented rules (STABLE\_NEW for persistence, EMERGING for growth), frozen as `discovery-scan@0.5.0`.
- Checks its own false positives: all 5 unmapped Imja candidates were reviewed as snow or ice, not open water.
- A scan limited to imagery available by 1 June 2023 marks the Purepu water body (source of the July 2025 Bhotekoshi flood) STABLE\_NEW from 2 May 2022. Its growth label (EMERGING) did not fire: the glacier is debris-covered, and by June 2023 the lake had not yet grown enough.
- Treats every flag as a candidate change requiring human review. It uses no AI or machine learning.

**Doesn't yet**

- No flood prediction, timing forecast or early warning.
- Not continuous: optical images miss cloudy periods, so a clear view comes roughly every 5 days at best.
- No radar (Sentinel-1), no downstream flow-path screening, no flood-impact mapping.
- Discovery covers only two tiles. Its growth rule needs visible ice next to a lake, so it misses lakes on debris-covered glaciers.
- No review actions in the viewer, no scheduled runs, no login.

## Phase map

Run the phases in order, 1 to 6. If time is short, skip Phase 4: Phase 5 and your checklist are must-haves, and the pitch can name flow-path screening and Sentinel-1 as next steps. Extras come only after Phase 5.

| Phase | What it covers | Old steps | Priority | Model | STOPs |
| --- | --- | --- | --- | --- | --- |
| 1. Rules and facts | Working rules, fact checks, Windows test fix, HANDOVER note, new roadmap committed | 0 | Must | Sonnet | 1 |
| 2. Story pages | Purepu case study, landing page, image chips saved as files | 8a, 8b | Must | Opus | 2 |
| 3. Review system | Imja candidates in the queue, review cards, candidates page, coverage page, read-only mode | 9a, 9b, 9c, 9d | Must (cards) and high value | Opus | 3 |
| 4. Extensions | Flow-path screening at Purepu, Sentinel-1 pilot | 10A, 10B | High value | Opus; Sonnet while runs wait | 3 |
| 5. Polish and pitch | Judge walkthrough, fixes, methods page, README, pitch script | 11a, 11b, 11c | Must | Opus | 3 |
| 6. Your checklist | Non-expert test, backup video, rehearsal, outreach | 11d | Must | None (you) | None |
| Extras | Pick items from a menu | 8c, 10C–10G | Optional | Opus | 1 per item |

## Phase 1: Rules and facts

Phase 1 puts the Working rules into `CLAUDE.md`, settles the facts the old roadmap got wrong, makes the tests run on Windows, and records the laptop move.

- **Why it matters:** every later prompt relies on these rules, the facts appear on the landing page, and every later phase runs the tests.
- **Before you paste:** finish the "Before Phase 1" list above, and save this doc as `docs/roadmap.md`. Paste the prompt into the same session as the setup check, so the HANDOVER note can include its result.
- **You'll get (STOP 1):** the `CLAUDE.md` section, the fact results with proposed wording fixes, the test-script diff, the pitch-numbers diff, and the HANDOVER note.
- **Quick check:**
  - The rules govern only how work is done, nothing about method or thresholds.
  - The country split, the first year of data and the measurement count come from Atlas and the registry, not from memory.
  - `npm test` passes from cmd.exe with no extra command, and the diff touches no measurement or discovery code.

```
Read CLAUDE.md and docs/HANDOVER.md. This laptop runs Windows.
I saved a new roadmap (five phases) as docs/roadmap.md. It replaces
"docs/Sachet remaining phases and Claude Code prompts.md".

Part 1. Add a section "Working rules for the remaining phases" to
CLAUDE.md, with exactly these rules:
1. Read CLAUDE.md and docs/HANDOVER.md before any work.
2. Inspect the existing repository before proposing an implementation.
3. discovery-scan@0.5.0 and the measurement method s2-mndwi-otsu@1.2.0
   stay frozen. Experiments live in separate code paths and are labelled
   "experiment" everywhere they appear.
4. Before any Earth Engine, external API or long-running work: estimate
   requests, runtime, storage and dependencies, and say in advance how
   the result will be read; then stop and wait for approval.
5. Every number shown or written must come from Atlas, a run report or a
   cited source; never invent or round beyond what the source supports.
   Numbers written into page text, the README or the pitch must also be
   in docs/pitch-numbers.md; charts and tables drawn live from Atlas
   are exempt.
6. Wording: never "AI", "predict", "forecast", "early warning",
   "continuous monitoring", "dangerous lakes", "at risk" or "will flood",
   and nothing on the "Never claim" list in docs/pitch-numbers.md. Use
   "identified glacial lakes", "every available clear Sentinel-2
   observation", "historical look-ahead", "candidate change requiring
   review", "features near the estimated flow path".
7. Run typecheck and tests after code changes.
8. Update docs/HANDOVER.md at every STOP and at the end of each phase,
   so a new session can resume from it.
9. Do not commit or push unless the prompt says so or I approve.
10. Never open, print or commit .env or the Earth Engine key. If a task
    needs a new secret, tell me the variable name and I will set it.
11. Any work that adds data to Atlas must keep the projected total under
    about 450 MB of the 512 MB limit. Back up before deleting anything,
    and delete only with my go-ahead.
12. Long runs: start them detached, so they keep running if the terminal
    or Claude Code closes, with output to a log file; propose the exact
    Windows command in the estimate. Before starting, remind me to plug
    in the charger, set sleep to Never when plugged in, set the
    lid-close action to Do nothing, and pause Windows Update for the run.
13. When a prompt has STOP points, stop at each one and wait for my reply.
14. At the end of every STOP and every finished task, copy your full
    reply to my clipboard: write it to a temp file outside the repo,
    then copy it with PowerShell's Set-Clipboard, reading the file as
    UTF-8 so characters like ±, ² and – survive. End the reply with
    "Copied to clipboard."

Part 2. Facts and docs/pitch-numbers.md:
a) Count the registry lakes by country. If there is no country field,
   say so; don't infer countries from coordinates without telling me.
b) Give the earliest and latest measurement dates in Atlas, the Earth
   Engine collection ID the measurement code uses, and what
   docs/pitch-numbers.md says about years of Sentinel-2 data. Where a
   scan window starts in 2016, say whether any image before 2017
   actually exists in it.
c) Report the stored-measurement count the way docs/pitch-numbers.md
   counts it (expect 37,005, with 1 marked invalid), and how it relates
   to the 5,471 measurement polygons from the setup check.
d) Search the docs, viewer text and README for wording these facts
   contradict (e.g. "Nepal's 47", "since 2016", "10-year") and propose
   corrected wording for each, including in docs/pitch-numbers.md.
e) Correct docs/pitch-numbers.md:
   - 5.1 plain-language says the rules "would already have flagged this
     lake for review on 2 May 2022". That contradicts its own footprint
     caveat and section 11. Reword: a scan limited to imagery available
     by June 2023 marks the lake STABLE_NEW from 2 May 2022. In "Why two
     numbers exist", "removing the advantage of hindsight" becomes
     "reducing".
   - Add a row: the conservative lead time from the look-ahead's imagery
     cut-off (2023-06-01) to the first reported impact (2025-07-07 21:30
     UTC), computed from the dates, as the answer to "when would Sachet
     actually have shown this?".
   - 5.4: state per body why EMERGING did not fire. B15: glacier
     adjacency only. B75: adjacency and growth (-4,908 m² against the
     16,279 m² required at the cut-off).
   - 6.1: 26 May to 28 June 2025 is 33 days, not "six weeks".
   - 6.3: the title reads as if Sachet's figure were at least the
     published one. Retitle it: Sachet's 0.451 km² on 7 July 2025 is a
     lower bound, below the published 0.64–0.75 km².
   - Give ± for every area a page or the pitch will quote.
   - Section 9: add "AI", "dangerous lakes", "at risk", "will flood".
   - Section 8: add that spoken figures use whole pitches ("about 8 a
     year", "about 65"), since one decimal is finer than the ±.

Part 3. Make npm test work as committed on both Windows and the Mac.
Propose the smallest change for the NODE_OPTIONS script syntax (e.g.
cross-env) and for the test helper's hard-coded
/opt/homebrew/bin/mongod default (e.g. use MONGOMS_SYSTEM_BINARY only
when it is set, or the Homebrew path only when it exists). Test plumbing
only: no change to measurement or discovery code.

Part 4. Remove the old roadmap file with git rm, and update any
references to it so they point to docs/roadmap.md.

Part 5. Add a short note to docs/HANDOVER.md: Working rules added; the
project moved to a Windows laptop; the setup-check result in one line;
the fact-check results; the pitch-numbers corrections; the Windows test
fix.

STOP 1: show me the CLAUDE.md section, the fact results, the proposed
wording fixes, the pitch-numbers diff, the test-script diff and the
HANDOVER note. Wait for my OK. Then apply the approved changes, run
typecheck and npm test from cmd.exe, and commit and push everything.
```

## Phase 2: Story pages

Phase 2 builds the two pages judges remember: the Purepu case study (what happened and what Sachet recorded) and the landing page (Sachet in 30 seconds).

- **Why it matters:** a real event in Nepal makes the system concrete, and the landing page decides whether judges keep listening.
- **You'll get:** at STOP 1, both layouts with exact wording, the list of image chips, any new numbers for `pitch-numbers.md`, and an Earth Engine estimate. At STOP 2, both pages built, with desktop and phone screenshots, before anything is committed.
- **Quick check:**
  - A friend can say in one minute what Sachet saw at Purepu and what it did not do.
  - The Purepu timeline has the 1 June 2023 line, and 2 May 2022 is the only flag date on the page.
  - Every number on both pages is in `pitch-numbers.md`.
  - The chips are image files in the repo; neither page calls Earth Engine when it loads.

```
Read CLAUDE.md, docs/HANDOVER.md and docs/pitch-numbers.md; follow the
Working rules. Phase 2: two pages for judges with no geospatial
background, the Purepu case study and the landing page. Plain language
throughout; areas in km² with ± and an approximate football-pitch
equivalent in whole pitches (7,140 m², labelled approximate).

Image chips (both pages):
- Real Sentinel-2 natural-colour chips with Sachet's outline drawn and
  the date under each.
- Render them once and save them as image files in the repo; the pages
  must not call Earth Engine when they load. Keep the total size small
  and state it.
- Credit the imagery on each page: "Contains modified Copernicus
  Sentinel data [year]".
- Every chip date must have its area already in docs/pitch-numbers.md,
  or be added there first with its source.

Purepu case study page:
- Timeline of chips: the site in 2019–2022, the 2023 lake, the 2025 lake
  forming and growing, and after the event.
- Keep the two scans apart. The 2 May 2022 STABLE_NEW flag comes from
  the look-ahead (B75, scan 6abe0a00e8375e039ee386aa, imagery to
  1 June 2023). The 2023 and 2025 areas come from the full scan (B15,
  imagery to July 2025). Show only the 2 May 2022 flag date, never the
  full scan's own flag date. Under each later area, say in plain words
  that it was measured later, in the full record.
- Draw a vertical line on the timeline at 1 June 2023, labelled "The
  look-ahead test used only images before this line."
- Lower bounds read "at least". Sachet's 7 July 2025 area reads "at
  least" and stays separate from the published 0.638 km² (HI-RISK RHA
  report).
- "What Sachet recorded": the Purepu pitch sentence from
  docs/pitch-numbers.md section 10, word for word.
- Then why EMERGING did not fire, per body, from docs/pitch-numbers.md:
  in the full scan only glacier adjacency blocked it (the rule needs
  visible ice, and this glacier is debris-covered); in the look-ahead
  the growth condition also failed at the cut-off. Present the
  debris-covered glacier as a documented blind spot.
- A map: the lake site, the Bhotekoshi and Rasuwagadhi. Draw the river
  from map data only; no computed flow path (that is Phase 4).
- Sources: HI-RISK Rapid Hazard Assessment Report CN1; Xu et al.
  (EGUsphere 2026); Kathmandu Post, 11 July 2025.

Landing page:
- Purpose sentence: "Sachet re-measures 47 identified glacial lakes
  (21 in Nepal, 25 in the Tibet Autonomous Region of China, 1 in India)
  using every available clear May–November Sentinel-2 observation, and
  tracks how their observed water area changes over time." Then,
  separately: selected areas can also be searched for previously
  unmapped candidate water bodies, which a human reviews.
- A map of the 47 lakes, each linking to its lake page.
- An Imja Tsho before/after slider from two clear chips, outline drawn,
  dates and areas from docs/pitch-numbers.md (add them first if missing).
- Three plain-language facts, only from docs/pitch-numbers.md.
- A link to the Purepu page. Leave out the "Limits and coverage" link
  until Phase 3 builds that page.

STOP 1: propose both layouts and the exact wording; list every chip
(date, scan, area, source); list any numbers you will add to
docs/pitch-numbers.md; estimate the Earth Engine requests, runtime and
repo size for the chips. Wait for my approval.

Then render the chips, build both pages, take desktop and phone
screenshots, run typecheck and tests, and update HANDOVER.md.

STOP 2: show me the screenshots and the changed files. Wait for my
approval, then commit and push.
```

## Phase 3: Review system

Phase 3 answers the question every judge asks, "what if the satellite is wrong?", with a visible process: real Imja candidates in a review queue, cards with confidence and priority tiers, a candidates page, an honest coverage page, and a read-only mode so only you can act.

- **Why it matters:** the review step is what makes the system trustworthy, and the snow/ice candidates show it working.
- **Why read-only is here:** the review buttons are built in this phase, so their protection ships with them.
- **You'll get:** at STOP 1, a proposal (queue estimate, tier rules, card mock-ups, page layouts, read-only design). At STOP 2, the queue loaded and checked against the reclassification report. At STOP 3, everything built, with screenshots, before anything is committed.
- **Quick check:**
  - The candidate count and labels match the reclassification report exactly.
  - A snow/ice candidate shows Low confidence and a weak open-water check; Imja shows High.
  - No card says "risk"; tiers carry reasons, never percentages.
  - In a private browser window every action button is disabled, and a direct API request without the password is refused.
  - The coverage page names both tiles and at least one lake Sachet couldn't observe as open water, with the reason.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Phase 3:
the review system. Inspect the stored fields and any existing review
code first.

A. Review queue (Imja). Send the Imja discovery candidates (0.5.0
   classification of the 0.4.0 scan) to the review queue: rerun the scan
   without --dry-run, same --end 2026-09-29, reusing stored rows. Record
   the by-eye and spectral findings on the 5 unmapped candidates as
   review notes (snow/ice, not open water), with reviewer Kushal and the
   date of that review from HANDOVER.md (ask me if it isn't recorded).

B. Review actions: confirm, dismiss (with a reason), needs more data.
   Each action records reviewer and time. Actions are added, never
   overwritten; evidence is never deleted.

C. Cards. Each candidate and lake card shows:
   - Measurement confidence: High/Medium/Low, never a percentage, with
     its reasons, from stored fields: May–November observations and the
     years they cover, trend slope against its standard error, share of
     lower bounds, separability, and the NDWI open-water check
     (diagnostic only; it decides nothing).
   - Review priority: High/Medium/Low with reasons: growth significance,
     size, glacier contact, and growth against the lake's own history in
     the same season. Call it "review priority", never "risk". If glacier
     contact comes from visible ice, a negative result reads "no visible
     ice nearby (debris-covered ice is not detected)", never "no glacier
     contact".
   - The last clear observation and the gap since.

D. Candidates page: every candidate with its card; filters for unmapped
   or known, and reviewed or not; a plain note that candidates are
   screening results a human reviews, with the Imja snow/ice example.

E. "Limits and coverage" page: the scanned tiles (Imja, Purepu); what is
   not covered; known lakes Sachet could not observe as open water, with
   reasons from stored data; cloud and winter-ice gaps; the
   debris-covered glacier limitation found at Purepu. Then add the
   landing page's link to it.

F. Read-only mode, on by default. The API checks a password from .env
   before any review action; tell me the variable name and I will set
   it. The password never appears in the viewer's code. Without it, the
   viewer is view-only and the action buttons are disabled.

STOP 1: propose:
- for A, the Earth Engine requests and Atlas growth, and how you will
  check the result against the reclassification report;
- for C, the exact tier rules, with text mock-ups of the cards for Imja
  and for one snow/ice candidate;
- layouts for D and E, and the design for F.
Wait for my approval.

Then do A.

STOP 2: report the candidate count and labels next to the
reclassification report, and the 5 review notes. Wait for my OK.

Then build B to F. Test both modes of F, including a direct API request
without the password, which must be refused. Take desktop and phone
screenshots, run typecheck and tests, and update HANDOVER.md.

STOP 3: show me the screenshots, test results and changed files. Wait
for my approval, then commit and push.
```

## Phase 4: Extensions (experiments)

Phase 4 runs two experiments on the gaps judges ask about. One estimates where water from a changing lake would tend to go (flow-path screening, Purepu only). The other tests whether radar can measure lakes through monsoon cloud (Sentinel-1 pilot, 2–3 lakes).

- **Why it matters:** it connects a lake to the landscape below it and answers "what about clouds?", without claiming more than it shows.
- **Skip it if** the pitch is close. Phase 5 and your checklist come first, and the script can name both experiments as next steps.
- **You'll get:** at STOP 1, both proposals with costs and how each result will be read. At STOP 2, the flow-path result, committed after your OK. At STOP 3, the radar result.
- **Quick check:**
  - The estimated path approximately follows the Bhotekoshi toward Rasuwagadhi. If it doesn't, the method needs investigating; no hand adjustment.
  - The disclaimer sentence appears wherever the path appears.
  - If radar and optical disagree badly on dates where both are clear, radar stays an experiment and appears in the pitch only as a next step.
  - Both results are labelled "experiment" and stored apart from production measurements.

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules. Phase 4:
two experiments, kept separate from the frozen methods and labelled
"experiment" everywhere they appear.

Experiment 10A, flow-path and exposure screening, Purepu only:
- How to estimate the lake outlet; which DEM and flow method gives an
  approximate downhill path; a fixed length (e.g. 50 km); which
  OpenStreetMap features (settlements, roads, bridges, hydropower)
  within a fixed distance of the path.
- Wherever the path appears, state: "This is a terrain-based flow-path
  screening, not a flood-extent or flood-prediction model." Use
  "estimated flow path" and "features near the estimated flow path";
  never "at risk", "will flood" or "flood zone".
- Sanity check, decided now: does the path approximately follow the
  Bhotekoshi toward Rasuwagadhi? Report it either way; never adjust the
  path by hand. Extending to other lakes is a separate decision.

Experiment 10B, Sentinel-1 radar pilot on 2–3 identified glacial lakes
including Imja:
- Water mapping from Sentinel-1 GRD backscatter for June–September,
  where Sentinel-2 has gaps.
- Compare with Sentinel-2 on dates where both are clear. Define the
  agreement measure, and what counts as "agrees", before running.
- Report known steep-terrain problems (layover, shadow). Store results
  separately from production measurements.

STOP 1: for both, propose the method, data sources and licences (with
required attribution, e.g. OpenStreetMap), Earth Engine and API
requests, runtime, Atlas growth and repo size, and how each result will
be read. Wait for my approval.

Then run 10A: list the features near the path with their distance to
it, and show path and features on the Purepu map. Run typecheck and
tests, and update HANDOVER.md.

STOP 2: report the sanity check, the feature list and screenshots. Wait
for my approval, then commit and push 10A. If I say skip 10B, stop here.

Then run 10B (follow Working rule 12 if it is a long run) and make one
chart of Sentinel-2 gaps filled by radar. Run typecheck and tests, and
update HANDOVER.md.

STOP 3: report the agreement, the terrain problems and the chart. Wait
for my approval, then commit and push 10B.
```

## Phase 5: Polish and pitch

Phase 5 finds and fixes what would confuse or mislead a judge, then writes the README and a timed 3-minute script with honest answers to the hardest questions.

- **Why it matters:** one overclaim or mismatched number costs more trust than any feature gains.
- **You'll get:** at STOP 1, a ranked problem list, with nothing fixed yet. At STOP 2, the approved fixes with screenshots. At STOP 3, the README and the pitch script.
- **Quick check:**
  - A search of the viewer finds none of the banned words.
  - Every claim in the script appears in `pitch-numbers.md`.
  - The script fits in 3 minutes when you read it aloud at a normal pace.

```
Read CLAUDE.md, docs/HANDOVER.md and docs/pitch-numbers.md; follow the
Working rules. Phase 5: polish and pitch.

Part A, audit (fix nothing yet). Walk through the viewer page by page
as a judge with no geospatial background, with screenshots. List:
- every bug, confusing label, unexplained term and unsupported claim,
  ranked by how much it would hurt in a 3-minute demo, each with the
  page, the problem and a proposed fix;
- every banned word from the Working rules in user-facing text;
- every number on every page checked against Atlas and
  docs/pitch-numbers.md, with any mismatches;
- every technical term the viewer shows (e.g. MNDWI, Otsu, Sentinel-2,
  lower bound, uncertainty, separability, STABLE_NEW, EMERGING), with a
  one-sentence plain explanation.

STOP 1: show me the list. Wait for me to approve items.

Part B, fixes. Apply the approved items. Add hover explanations for the
technical terms. Add a Methods page in plain words: how ± is calculated;
when a change counts as significant (larger than its uncertainty and
sustained); the May–November season rule and why (winter lake ice can
look like water); the Imja validation. Take screenshots, run typecheck
and tests, and update HANDOVER.md.

STOP 2: show me the screenshots and changed files. Wait for my approval,
then commit and push.

Part C, README and script.
1. README.md for judges: what Sachet is (one plain paragraph); what it
   does today and what it does not do yet (from the two lists in
   docs/roadmap.md); screenshots; how it works (short); limits; how to
   run it, including on Windows.
2. docs/pitch-script.md: 3 minutes in this order: problem, idea, proof
   (Imja validation, Purepu look-ahead, snow/ice candidates caught by
   review), limitation, extension, vision (a direction, not a current
   capability). If Phase 4 was skipped, present flow-path screening and
   Sentinel-1 as next steps. Mark the time and the page to show at each
   step. Then the 10 hardest questions judges might ask, each with a
   short honest answer from docs/pitch-numbers.md. Include: "When would
   you actually have known about Purepu?", "What about clouds?", "Did
   Sachet catch the 2026 Rasuwa flood?", "Is this AI?" and "Why should
   we trust the satellite?".

STOP 3: show me both files. Wait for my approval, then commit and push.
```

## Phase 6: Your checklist

These are yours to do; there is no prompt.

- [ ] **Non-expert test:** after the demo, a friend with no geospatial background explains Sachet back in two sentences.
- [ ] **Backup demo video** following the script, in case Wi-Fi or the laptop fails on the day. The pages need Atlas, so record it while online.
- [ ] **Rehearse** the 3 minutes at least 5 times, and the Q&A with a teammate playing a sceptical judge.
- [ ] **Outreach emails**, once the pitch numbers are final, with the Purepu look-ahead as the hook: James Pope (jp16127@bristol.ac.uk), Milan Arjel, Mohan B. Chand, Basanta Raj Shrestha. Draft them in the chat.

## Optional extras

Do these only after Phase 5, if time remains. One prompt covers all six: edit its first instruction line to list the items you want, and Claude Code handles them one at a time, each with its own STOP.

| Item | Old step | Condition |
| --- | --- | --- |
| E1 Nepali toggle | 8c | You check the Nepali reads naturally before it's built |
| E2 Flood-impact design note | 10C | Design note only; no code |
| E3 Open-data export | 10D | Licence compatible with the ICIMOD inventory's terms; Copernicus credit |
| E4 Gokyo recall test | 10E | Only if projected Atlas stays under about 450 MB |
| E5 Weekly review digest | 10F | Sample only; nothing is sent |
| E6 Debris-covered glacier adjacency | 10G | Labelled as developed after the Purepu backtest; Purepu never cited as validation |

```
Read CLAUDE.md and docs/HANDOVER.md; follow the Working rules.
Do only these items: [E1, E2, ...]. Handle them one at a time: propose,
estimate where needed, STOP and wait for my approval, then build, test,
update HANDOVER.md, and wait for my approval to commit.

E1. Nepali: a Nepali version of the plain term explanations from Phase
    5, and a Nepali toggle for the landing page, the Purepu page and lake
    page headings. Keep English where no common Nepali word exists. Show
    me the Nepali text before building.

E2. docs/proposals/flood-impact-assessment.md, a design note only, no
    code: pre-event imagery -> event and post-event imagery ->
    water-change and inundation mapping -> affected infrastructure and
    land; candidate data (Sentinel-1, Sentinel-2); how it could be tested
    on the July 2025 Bhotekoshi event; costs; limits. State at the top
    that this is a separate, future flood-mapping capability, not part of
    Sachet's demonstrated system.

E3. A download page and API endpoint with each identified glacial lake's
    area history (date, area, ±, lower-bound flag, method version, scene
    IDs) as CSV and GeoJSON, with a licence and citation line. Check the
    ICIMOD inventory's terms before including its outlines or names, and
    credit "Contains modified Copernicus Sentinel data".

E4. Estimate a frozen discovery-scan@0.5.0 dry run on the tile
    containing Gokyo (27.975583, 86.680639): requests, runtime, Atlas
    growth. Skip it if projected Atlas would exceed about 450 MB. After
    approval, report recall of known GLO lakes in that tile and the
    candidates with NDWI diagnostics.

E5. A sample weekly digest for reviewers (not the public), in English
    and Nepali, from Atlas: candidates needing review, review-priority
    tiers with reasons, last clear observation. One command, HTML output.
    Do not set up sending.

E6. Experiment, developed AFTER the Purepu backtest: glacier adjacency
    from a glacier inventory outline (e.g. RGI, which maps debris-covered
    glaciers) instead of visible ice pixels. Propose the data source,
    licence and cost. Then test offline on the stored Imja rows: how many
    EMERGING labels change, recall of the 46, new unmapped candidates.
    Do not change discovery-scan@0.5.0 and do not cite Purepu as
    validation. Report and wait.
```

## What changed from the 30 September roadmap

| Change | Why |
| --- | --- |
| 18 prompts became 5 phase prompts and 1 extras prompt | Fewer hand-offs; STOP points keep every approval step |
| Working rules: new rules 10–13; rules 4, 5, 6 and 8 extended | Secrets, Atlas storage, long runs on Windows, STOP points and resuming; deciding how results are read; the Never-claim list |
| "Nepal's 47" and "since 2016" removed | Not all 47 lakes are in Nepal, and Earth Engine's Level-2A data may only start in 2017. Phase 1 confirms both |
| Purepu page keeps the look-ahead and full scan apart, with a line at 1 June 2023 | The 2023 and 2025 areas come from the full scan; the line shows what the look-ahead could see |
| Conservative lead time added to `pitch-numbers.md` | An honest answer to "when would you actually have known?" |
| Image chips saved as files | The demo shouldn't depend on how fast Earth Engine is that day |
| Read-only mode moved into Phase 3, with the password check in the API | Review buttons are built there; anything in the viewer's code is readable by anyone |
| "Glacier contact" reason text | Avoids implying there is no glacier where ice is only hidden under debris |
| Plain term explanations moved into Phase 5 | The walkthrough will flag unexplained terms anyway; only the Nepali toggle stays optional |
