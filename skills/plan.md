# /plan -- Lock Your Approved Plan Before Building

Use this skill once the human agrees on the goals in `roadmap/plan.md`.

## Instructions for the AI Agent

1. Read `roadmap/plan.md` and verify every goal (`[G1]..[GN]`) lists concrete target files and clear human-verifiable behavior.
2. Confirm with the human that `## Protected Files` includes auth, billing, data-deletion, or critical test files that must stay untouched.
3. Have the human run `planlock approve` (which seals `plan.lock.json` with SHA-256 hashes and baseline test assertions).
4. Never modify `plan.lock.json` directly or silently weaken tests during implementation.
