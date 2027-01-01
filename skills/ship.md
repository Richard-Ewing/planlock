# /ship -- Verify Everything and Attach a Launch Receipt

Use this skill right before opening a pull request or tagging a release.

## Instructions for the AI Agent

1. Run the repository's own test suite (`npm test` or equivalent) and confirm all tests pass.
2. Run `planlock check` and confirm exit code **0** (`0` blocked findings).
3. Run `planlock receipt --format md` and paste the generated Launch Receipt into the pull request description.
4. Report any remaining warnings or human overrides transparently -- never hide them.
