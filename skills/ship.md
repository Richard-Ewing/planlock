# /ship -- Verify Checkpoints, Run Ship-Guard Handoff, and Attach Launch Receipt

Use this skill right before opening a pull request or tagging a release.

## Instructions for the AI Agent

1. Run the repository's own test suite (`npm test`, `pytest`, or equivalent) and confirm all tests pass.
2. Run `planlock ship --format md` (which runs `planlock check` plus local `agent-ship-guard` secret/mock/slop scanning when installed) and confirm exit code **0**.
3. Paste the generated unified Launch Receipt into the pull request description.
4. Report any remaining warnings, reopened checkpoints, or human overrides transparently -- never hide them.
