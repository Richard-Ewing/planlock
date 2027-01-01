# /check -- Catch AI Shortcuts Before Merging

Use this skill after implementing changes and before declaring any task finished.

## Instructions for the AI Agent

1. Run `planlock check --json` in the repository root.
2. If any finding has `severity: "blocked"`:
   - **Protected file edit:** Revert the unauthorized change immediately unless the human explicitly re-approves.
   - **Weakened or skipped test:** Fix the underlying code bug instead of skipping or loosening assertions.
3. If `PLAN_DRIFT_DETECTED` appears, inspect every listed `directFiles` and `inferredFiles` entry so code stays aligned with the updated plan.
4. Only use `--allow-test-edit --reason "..."` when the human explicitly asked to rewrite a test specification.
