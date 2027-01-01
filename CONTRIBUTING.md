# Contributing to Planlock

Contributions, bug reports, false-positive reports, and test-framework parser improvements are welcome.

## Local Development

Requirements: Node.js 20 or newer (zero runtime dependencies).

```bash
git clone https://github.com/Richard-Ewing/planlock.git
cd planlock
npm test
npm run demo
npm run bench
```

## Contribution Guidelines

1. Keep runtime dependencies at **0** (`package.json` uses Node.js built-ins only).
2. Add unit tests under `test/` for every new check, edge case, or bug fix.
3. Keep all user-facing CLI output and board text in plain English first, with technical metadata in `--json` output and developer docs.
4. Never exaggerate detection guarantees: document exact supported syntax and known limitations honestly.
5. Run `npm test` before opening a pull request.
