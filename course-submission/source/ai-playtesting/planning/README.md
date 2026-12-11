# Locked planning inputs

These are pre-execution snapshots. `not_started`, zero counts and `planned_not_started` schedule cells describe their creation time; they are not a summary of the completed experiment. The original values, seed and schedule rows are retained.

The final Runner reads the budgets from `formal-budget-lock.json` and transforms `formal-schedule-draft.csv` into its staged execution order in `cli.mjs`. The preparation filename does not imply a replacement schedule. Final outcomes are in [the submission data folder](../../../data/): 40 valid trials and one failed attempt retained separately. No historical status was rewritten as a result.
