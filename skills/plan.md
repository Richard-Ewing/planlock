# /plan -- Select Engineering Strategy & Lock Your Approved Plan

Use this skill once the human agrees on the goals in `roadmap/plan.md`.

## Instructions for the AI Agent

1. Run `planlock plan --json` to inspect the auto-selected engineering playbooks (`Security + Auth`, `Data + Recovery`, `UI + Accessibility`, `API + Reliability`, `AI + Evaluation`, or `Light Copy + Docs`) for each goal and each task.
2. Verify every goal has clear `Files:` links, testable checkpoints (`MaxRetries: 3`), and protected critical files under `## Protected Files`.
3. Have the human run `planlock approve` to seal goals, strategy, checkpoints, protected files, and test baselines into `plan.lock.json`.
4. Never modify `plan.lock.json` directly or silently weaken tests during implementation.
