# /roadmap -- Turn Your Idea Into Plain Goals

Use this skill in Claude Code, Cursor, GitHub Copilot, Codex, or Google Antigravity before writing application code.

## Instructions for the AI Agent

1. Ask the builder **3 plain-English questions** if `roadmap/plan.md` does not exist yet:
   - Who is this product for and what daily frustration does it remove?
   - What are the **3 to 5** things it must do reliably on day one?
   - Which existing files or safety rules must never be broken while building?
2. Write or update `roadmap/plan.md` using clear `[G1]`, `[G2]`, `[G3]` goal IDs and link the specific files under each goal (`Files: ...`).
3. List critical files under `## Protected Files`.
4. Stop and ask the human to review `roadmap/plan.md` and run `planlock approve` before changing code.
