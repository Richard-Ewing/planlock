# /roadmap -- Inspect Repo First, Then Turn Your Idea Into Plain Goals

Use this skill in Claude Code, Cursor, GitHub Copilot, Codex, or Google Antigravity before writing application code.

## Instructions for the AI Agent

1. Run `planlock discover --json` first to inspect what already exists in the repository (stack, tests, and sensitive files) instead of guessing.
2. Ask the builder **3 plain-English questions** if `roadmap/plan.md` does not exist yet:
   - Who is this product for and what daily frustration does it remove?
   - What are the **3 to 5** goals it must deliver reliably?
   - Which existing files or safety rules must never be broken while building?
3. Write or update `roadmap/plan.md` using clear `[G1]`, `[G2]`, `[G3]` goals, optional per-goal tasks (`- Task [G1-T1]: ...`), concrete checkpoints (`- Checkpoint [G1-CP1]: ... | Verify: npm test`), and `## Protected Files` (include sensitive files flagged by `planlock discover`).
4. Run `planlock plan` so the human can review the auto-selected engineering strategy per goal and per task before approving.
