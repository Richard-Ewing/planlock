# /check -- Catch AI Shortcuts, Reopened Checkpoints, and Plan Drift

Use this skill after implementing changes and before declaring any task finished.

## Instructions for the AI Agent

1. Run `planlock check --json` in the repository root.
2. If any finding has `severity: "blocked"`:
   - **Protected file edit:** Revert the unauthorized change immediately unless the human explicitly re-approves.
   - **Weakened or skipped test (JS/TS or Python):** Fix the underlying code bug instead of skipping or loosening assertions.
   - **Escalated checkpoint (`CHECKPOINT_ESCALATED`):** Stop retrying blindly and explain the blocker to the human.
3. If `PLAN_DRIFT_DETECTED` or `CHECKPOINT_REOPENED` appears, re-check every listed `directFiles` and `inferredFiles` entry and re-verify the reopened checkpoint with `planlock checkpoint pass <ID>`.
4. Only use `--allow-test-edit --reason "..."` when the human explicitly asked to rewrite a test specification.
