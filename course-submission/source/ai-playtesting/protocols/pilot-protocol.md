# Gem Match independent-session pilot protocol

> Historical development material (Phases 3/3A), not the instructions used for the 40 formal API trials. The formal implementation is ../api-runner/; the actual system prompt is its evaluator.mjs SYSTEM constant, also saved in ../../../prompts/evaluation_prompt.txt. Formal attempts used fresh API message contexts and verified-empty Playwright Browser Contexts, not Codex child threads or persistent Chrome Profiles.

This document is an orchestration protocol, not gameplay evidence or a source of ratings. Pilot data must not count toward formal trials.

## Independence

The parent conversation participated in game modification and is therefore ineligible to evaluate. Its role is scheduling, preserving raw reports and calculating cost assumptions only. Each actual pilot evaluator is a new agent created with `fork_turns="none"`. No parent conversation, game source, modification hypotheses, expected direction or previous ratings are passed. Evaluators may not read the project or other sessions. Both use the same inherited model configuration; the exact model snapshot is recorded only if the runtime exposes it.

The fresh transcripts provide conversational separation, not a new machine/account or a filesystem access-control boundary. Browser storage, common tools and model weights may be shared. Do not describe this as a guaranteed double-blind or process-isolated experiment. Each evaluator receives one neutral version identifier and one URL. The port-to-version mapping is retained by the controller and withheld from the evaluator. Visible in-game differences cannot be hidden without altering the treatment.

## Predetermined budget and rubric

- Setup: verify actual local browser access and an observable gem grid. Open a new tab and preserve unrelated user tabs. If available, click New Board once to initialize; do not clear user storage/settings.
- Active trial: up to 12 attempted adjacent swaps (24 gem clicks), or 8 minutes active time, whichever occurs first. Invalid swaps count. Try to make at least three matches without exceeding the budget; this is not a required invented success count.
- Setup/tool discovery is timed separately. If the board cannot be observed, do not start a fictional gameplay timer. A blank image or HUD-only accessibility tree is insufficient for choosing gem swaps.
- Start/end and action/response timestamps should be collected from actual clock calls or native tool timing. Mark unavailable timestamps null; never backfill precise times from guesses.
- Engagement: felt interest and attention. Functionality: observed usability, responsiveness and rule behavior. Willingness to Continue: desire to keep playing after the budget.
- Each is an LLM judgment from 1–10 (1 very poor, 5 mixed, 10 very strong) with 1–2 sentences tied to actual observations. No score formulas from points, moves or elapsed time. No prediction about human participants.
- Insufficient gameplay evidence => null ratings and blocked/partial status, not a low score for the game. Infrastructure failures are not game quality judgments.

## Evidence and success criterion

Keep raw evaluator report, exact assignment prompt, session/task locator, observable actions/responses, errors, count of gem clicks/attempted swaps/effective swaps, and final visible state. Reference native tool outputs by session and sequence if files cannot be exported; do not claim screenshots are saved unless they were actually saved. No source-code substitute, DOM hidden state or synthetic canvas simulation is permitted.

A successful pilot requires genuine board observation, control, several verified feedback-producing gameplay actions, and sufficient experience for all three ratings in each of two separate fresh sessions. If either version fails this gate, do not recommend launching 40 formal trials. Keep failures and administrative attempts rather than silently replacing them with successful records.

## Pre-game scheduling

The controller randomized the two assigned local endpoints before gameplay using Python `secrets.SystemRandom().sample`. The observed result was 8202 then 8102. Labels K7 then R4 were assigned without implying quality. Non-gameplay administrative attempts were retained separately and were not scored.

The exact neutral evaluator prompt is kept alongside the pilot records. Do not give this controller protocol or endpoint mapping to evaluator sessions.
