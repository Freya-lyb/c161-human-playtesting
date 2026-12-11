# Logging contract v2

> Historical development material (Phases 3/3A), not the instructions used for the 40 formal API trials. The formal implementation is ../api-runner/; the actual system prompt is its evaluator.mjs SYSTEM constant, also saved in ../../../prompts/evaluation_prompt.txt. Formal attempts used fresh API message contexts and verified-empty Playwright Browser Contexts, not Codex child threads or persistent Chrome Profiles.

`trial-record.schema.json` and `trial-record-template.json` describe new records. Old v1 Pilot records are preserved, not silently rewritten. `dataset=pilot` never counts toward the formal 40. The new infrastructure pilots deliberately do not collect experience ratings; their three rating fields are null with `status=not_collected_control_pilot`.

## Identity provenance

- `model.actual_id` must come from the evaluator's own runtime metadata or a provider response, not the model picker, default example or parent assumption.
- In this environment the documented `nodeRepl.requestMeta['x-codex-turn-metadata']` exposes `model`, `reasoning_effort`, `session_id`, `thread_id` and `thread_source`. Parse JSON if a string, whitelist just these fields; do not dump secrets or unrelated metadata.
- Controller observation: model `gpt-6.1-sol`, reasoning `medium`. A child independently confirmed the same model. Child `thread_id` differs from shared root `session_id`. Preserve both; canonical `/root/task_name` is an activity locator, not an API session UUID.
- The configured model matches `gpt-6.1-sol` / medium. The global config has no explicit `model_provider`; runtime metadata does not expose an endpoint provider. Record actual provider null/Unknown rather than infer a concrete endpoint. OpenAI is the model vendor; planned OpenAI API use is a separate future execution choice, not evidence of this pilot's billed route.
- An alias such as `gpt-6.1-sol` is an actual model ID label, not proof of an immutable dated weights snapshot. Preserve missing snapshot / usage as unknown.

## Evidence and timestamps

Before each grouped input, record UTC via `new Date().toISOString()` inside the CUA call and emit an event ID. After input, request a fresh AX/screenshot observation and record another UTC. Keep screenshot references `{agent_thread_id, agent_task_locator, observation_sequence, observed_utc, tool}`. If image bytes are only inline native tool outputs, `file_path=null` and `kind=inline_native_tool_output`; do not invent PNG paths or hashes.

Capture final state screenshot and gameplay end time **before** window cleanup. Keep cleanup time separately. Missing values stay null; no reconstruction from final counters. Log failed calls and retries as real events. Coordinates describe actual inputs at the observed viewport, not a reusable solution for a new random board.

The native CUA API exposes screenshot bytes/inline outputs but no documented file-export operation in its current API. Inline references are an allowed evidence mode; standalone image export and durable whole-session export are distinct capabilities that must not be claimed as verified. Retain native session activity alongside the JSON records before submission. No speculative raw screenshots of unrelated personal tabs should be exported.

## Browser isolation evidence

Record actual unsigned new profile name and `chrome://version` Profile Path. Verify pre-game `chrome://settings/content/all` shows 0 B and no entries after clearing only this new disposable profile. Never reuse a profile, never clear the user's ordinary profile, never claim Incognito/new tab is equivalent. No game-origin storage exists before first visit in the new, unsynced profile; SessionStorage is fresh in its new browsing window. This is construction plus aggregate site-storage UI verification, not per-API DevTools readback. Keep the distinction explicit for Cookies, LocalStorage, SessionStorage and IndexedDB.

If setup fails, profile_path and clearance fields remain null/false, gameplay must not start, ratings remain null, and `status=isolation_failed` or `setup_failed`. A controller's successful profile probe does not prove a child's failed setup is isolated.

## Formal validity gate

A formal completed record requires: exact actual model ID and known provider, unique fresh agent thread ID, unique new profile path, verified empty pre-game baseline, start/end timestamps, observed actions with real screenshot references, three bounded 1–10 LLM ratings with evidence-based reasons, all errors/attempts retained, and an approved fixed protocol/model configuration. No synthetic grades or zero-filling missing scores. API usage/cost can remain Unknown if unavailable, but the report must not present an estimate as actual spend; a cost-enforcement mechanism is needed before running a paid batch.

Stop and mark infrastructure failure if identity or isolation cannot be established. Lack of access is not a functionality score. Control-only success establishes only tested controls, not complete treatment exposure, subjective experience or terminal-state correctness.
