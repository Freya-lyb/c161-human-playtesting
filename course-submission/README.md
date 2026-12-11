# STATS C161 Bonus Project: AI Agents as Playtesters

This course submission covers Water Sort, Gem Match, 2048 and Retroban/Sokoban. All course materials below are under `course-submission/`; the Human Testing Portal remains at the repository root.

## Contents

- `source/games/<game>/{original,modified}/`: all eight versions with unchanged game code, runtime assets and attribution. Duplicate raw Sokoban inputs are losslessly packaged under source/assets/; restore them as described below.
- `source/ai-playtesting/api-runner/`: the actual custom OpenAI/Playwright Agent runtime, official-client dependency manifest/lockfile, system/action/rating schemas and turn construction.
- `data/human_ratings_english.csv`: 48 records, six participants P01–P06, eight conditions each; all 144 numeric ratings unchanged. Includes anonymous IDs, three categories, version and playing order, timestamps, stop reasons and translated feedback.
- `data/ai_ratings.csv`: all 40 valid trials, five per game-version, with all 120 ratings and reasons. `trial_label` gives Trial 1–5 within each condition; `trial_id` retains the actual original attempt identifier. Numbering uses recorded execution order, not the rating. Original fields and scores are unchanged.
- `data/ai_attempts.csv`: retained 41-attempt index, including one failed attempt, which is not counted as a scored trial.
- `data/experiment_metadata.json`: locked version mapping, actual model/settings/budgets, assignment seed and schedule.
- `data/analysis_results.json`: group means, sample SDs, 24 matched Human differences and descriptive sensitivity checks.
- `prompts/`: the shared instruction actually used across the 40 API trials and each trial's actual neutral game/ID/budget suffix.
- `analysis/`: offline analysis script, requirements and comparison figure.
- `report/`: the unchanged final five-page PDF, under 10 MB.

## Reproduce the reported analysis without an API

From **this course-submission folder**, use Python 3.10 or newer:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r analysis/requirements.txt
python analysis/analysis.py --directory data
```

This recalculates the summaries and regenerates the difference figure in `data/`. For statistics only, without plotting dependencies:

```bash
python3 analysis/analysis.py --directory data --no-figure
```

The published figure snapshot in `analysis/` uses the same data. Human comparisons pair versions within participant; AI comparisons use independent means, not artificial paired trials. SD uses the n−1 denominator. The total is the sum of three 1–10 ratings. All completed records remain in primary results; no significance tests were used.

## Source setup and experiment method

Games require Node >=20; the API Runner requires Node >=22. Python >=3.10 supports the offline scripts. From this `course-submission/` folder, first enter `source/` and restore the unchanged raw Sokoban inputs (Python standard library only):

```bash
cd source
python3 scripts/restore-sokoban-puzzles.py
```

Then start the games:

```bash
npm run dev
# In a second terminal, also working in course-submission/source/:
node scripts/serve.mjs all modified
```

Original ports: Water Sort 8101/water-sort/, Gem Match 8102, 2048 8103, Sokoban 8104. Modified ports: 8201/water-sort/, 8202, 8203, 8204 respectively, all under localhost.

The AI workflow was Screenshot observation → LLM decision → Browser action → Game feedback → Repeat → Independent ratings. It used OpenAI gpt-6.1-sol, medium reasoning effort, a fresh LLM conversation and verified-empty Browser Context for each attempt. Evaluators received no source code, modification hypotheses, true version identities or prior trials' scores. Runtime implementation is in `source/ai-playtesting/api-runner/{cli,api,browser,evaluator,guard,recovery}.mjs`. Exact shared instructions and task suffixes are under `prompts/`; executable JSON schemas are in `evaluator.mjs`.

The Runner requires Node >=22 and an installed Google Chrome on a graphical desktop (Playwright uses `channel: chrome`, headed mode). Its dependencies are pinned. Starting from `course-submission/`, install without a paid request:

```bash
cd source/ai-playtesting/api-runner
npm ci --ignore-scripts
```

No API key is included. Future gameplay calls require `OPENAI_API_KEY` in the invoking process, valid account access and spending control. Statistical reproduction requires none. See [API operation](source/ai-playtesting/api-runner/README.md) for supported commands, isolation, recovery and cost safeguards. Do not launch paid gameplay merely to inspect this submission. Optional Agent tests are not distributed; `npm test` in the Runner is not supported. The six runtime modules and pinned dependencies are unchanged.

For the included offline Human Portal validation, run `npm run human:test` from `source/`. Its seven tests use marked in-memory engineering fixtures, not participant data. `npm run human:build` and `npm run human:preview` build the static portal and serve `http://localhost:8300/study/?preview=1`. The broader browser acceptance suite and its historical QA reports are not part of this source copy.

Earlier protocols and planning snapshots are labeled historical. The completed formal experiment used the API Runner described above, not the earlier Codex child-thread/Profile approach.

Budgets were: Water Sort first two levels / 40 pour attempts / 10 min; Gem Match one round to Out of Moves / 120 swap attempts / 15 min; 2048 default 4×4 / 60 directions / 10 min; Sokoban LearningSokoban Level 1 / 80 directions / 10 min. Humans used the same nominal tasks but could stop early and used different devices. Per game, exactly three humans played Original first and three Modified first. A/B decoding: A=Original for Water Sort/Gem Match/2048; A=Modified for Sokoban. IDs, order and decoded versions are explicit in the CSV and metadata.

## Scope and limitations

Water Sort AI source/destination clicks had no intervening selected-state screenshot; treatment exposure is unverified, despite genuine gameplay. All 2048 AI ratings really were 8/8/8. Human early stops, reported problems, a nested interrupted unscored attempt and a friendship-score comment remain faithfully represented. Fresh sessions do not establish independence of model knowledge. See the PDF for descriptive comparisons and limitations.

Full API-response/evidence logs and the complete PNG collection are retained locally, not published here. Since this project used a custom API Agent, the required Agent code is supplied; conversation logs are not being substituted for missing Agent source. No real participant names, original-language survey exports, API keys, account credentials or machine-specific setup records are included.

## Instructor sources and attribution

Water Sort: https://github.com/mashukui/web-games

Gem Match: https://github.com/gamelabz/html5-game-match-3

2048 pinned commit: https://github.com/Hanazar-Games/2048-Original/tree/d5623620faa81a7f11dc92fa1dca235a64e96063

Retroban: https://github.com/607011/Retroban

Upstream licenses/notices and game READMEs are preserved in the source folders. Upstream READMEs describe their own contribution/build workflows; use the study commands above rather than upstream regeneration, indexing or release commands on these frozen snapshots. No game or score was changed during publication preparation; the report received the documented reproduction corrections.


## Sokoban asset packaging

All 319 advertised runtime `puzzles/xsb-concat/` collections remain in each variant, including LearningSokoban Level 1 and default Novoban. The full list.txt, JS, CSS, sprites, fonts, audio, Service Worker and level bytes are unchanged. No puzzle collection was removed from the playable selector.

The 550 raw `puzzles/xsb/` inputs are identical between variants. A single lossless archive plus SHA-256 manifest replaces the two large raw copies; LearningSokoban.xsb and Novoban.xsb also remain unpacked in both variants. Run the restore command before serving the complete source snapshot, Service Worker/precache inspection or `puzzles/concat.py`. It restores independent file copies to both original paths and refuses to overwrite edits. Restored inputs are ignored by Git; do not force-add them again.

Online gameplay loads xsb-concat, not these raw inputs. The raw inputs are nevertheless retained in the archive because upstream preprocessing and the precache manifest reference them. Existing upstream PWA/subpath/precache issues are not fixed or reclassified as passing. The full original source ZIP and original project files remain unchanged locally.
