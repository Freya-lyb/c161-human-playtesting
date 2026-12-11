# Historical protocols and record formats

These files preserve the earlier Pilot/Codex browser-control approach and proposed record formats. They are not the instructions or validity implementation used for the completed 40 formal API trials. Template variables and null/default values are intentional examples, not missing final observations.

The formal Agent uses OpenAI `gpt-6.1-sol` with medium reasoning effort, a fresh API message context per attempt, and a verified-empty Playwright Browser Context. Its executable system prompt and action/rating schemas are in [evaluator.mjs](../api-runner/evaluator.mjs); its controller is [cli.mjs](../api-runner/cli.mjs).

The actual saved shared prompt and per-trial task suffixes are in [the submission prompts folder](../../../prompts/). Final ratings, failure-attempt index and experiment metadata are in [the submission data folder](../../../data/). Use those materials to interpret the formal experiment.
