# Planlock

**Have an idea? Build it with AI. Keep it on track.**

[![CI](https://github.com/Richard-Ewing/planlock/actions/workflows/ci.yml/badge.svg)](https://github.com/Richard-Ewing/planlock/actions/workflows/ci.yml)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20.0.0-1e3426)](./package.json)
[![Zero Dependencies](https://img.shields.io/badge/runtime_dependencies-0-166534)](./package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-565249)](./LICENSE)

AI coding tools write code fast. They also skip failing tests to turn builds green, rewrite files you told them not to touch, and drift away from the product you actually planned.

**Planlock** is a free, local, Git-native toolkit that locks your approved product plan in Git, blocks edits to protected files, catches weakened or skipped tests, flags code that drifted from your plan, and writes a verifiable launch receipt before anything merges.

No cloud accounts. No subscriptions. Zero LLM calls to verify.

![Planlock Overview: Build products with AI without the chaos](./docs/assets/planlock-hero.png)

---

## Try It In 10 Seconds

Run the self-contained walkthrough on a sample **AI Work Organizer** app (creates an isolated temp folder, simulates 3 real AI shortcuts, catches them, fixes them, and cleans up):

```bash
npx --yes github:Richard-Ewing/planlock demo
```

Real output (measured locally, 0 API keys):

```text
Planlock Demo -- FocusBoard (AI Work Organizer)
------------------------------------------------------------
[1/4] Approved plan locked (SHA-256: 2e77b7791603)
      Protected files enforced: 3
      Test files sealed:        1

[2/4] Simulated 3 real AI shortcuts during build:
      [BLOCKED] Stopped edit to a protected file (src/storage/delete-guard.js)
      [BLOCKED] Stopped AI from skipping a test (test/delete-guard.test.js)
      [BLOCKED] Stopped AI from weakening a test (test/delete-guard.test.js)
      [WARNING] Caught code that no longer matches your plan (src/tasks/priorities.js)
               Direct plan file:     src/tasks/priorities.js
               Connected import:     src/ui/today-view.js

[3/4] Reverted unsafe AI edits and re-approved updated Goal 2:
      Status: PASS (4/4 checks passed in 15.35 ms)

[4/4] Verifiable Launch Receipt generated:
      Receipt SHA-256: b8adf8015e7664eb
      Demo finished locally in 136.82 ms (0 API keys, 0 cloud accounts).
```

---

## How It Works (4 Plain Steps)

| Step | What You Do | Command |
| :--- | :--- | :--- |
| **1. Turn your idea into a plan** | Write plain goals and protected files in `roadmap/plan.md` | `planlock init` |
| **2. Approve your plan** | Lock goals, protected files, and test baselines in Git | `planlock approve` |
| **3. Let AI build, then check** | Catch weakened tests, protected edits, and plan drift | `planlock check` |
| **4. Ship with proof** | Generate a plain-English + JSON receipt for your PR | `planlock receipt` |

---

## Optional Local Visual Board (`localhost:4173`)

Prefer seeing your plan, checks, and launch receipt in a calm browser view instead of raw terminal output? Launch the interactive FocusBoard sample board in **1** command (auto-opens your browser, cleans up when stopped):

```bash
npx --yes github:Richard-Ewing/planlock board --demo
```

Or run it against your own repository (add `--no-open` on headless machines):

```bash
npx --yes github:Richard-Ewing/planlock board
```

`planlock board` binds strictly to `127.0.0.1` (loopback only) and reads directly from your repository's real `roadmap/plan.md` and `plan.lock.json` files:

![Live screenshot of planlock board running locally on 127.0.0.1](./docs/assets/planlock-board-live.png)

---

## Works Underneath Every AI Coding Tool

Planlock does not replace your coding agent or your spec framework. It sits underneath them inside Git so every tool obeys the same locked rules:

- **Coding agents:** Claude Code, Cursor, GitHub Copilot, OpenAI Codex, and Google Antigravity (including Antigravity Orchestrator).
- **Planning and review workflows:** Pairs cleanly underneath `github/spec-kit`, `Fission-AI/OpenSpec`, and `garrytan/gstack`.
- **Drop-in agent skills:** `planlock init` installs four reusable workflow files under `.planlock/skills/` (`/roadmap`, `/plan`, `/check`, `/ship`).

### Run Automatically In GitHub Actions

```yaml
- name: Verify approved plan and guardrails
  run: npx --yes github:Richard-Ewing/planlock check
```

Need to intentionally rewrite a test suite? Record an explicit human override in your receipt instead of bypassing checks silently:

```bash
npx --yes github:Richard-Ewing/planlock check --allow-test-edit --reason "Updating test spec for approved Goal 2 change"
```

---

## Under the Hood (For Developers)

### Plain-English To Technical Mapping

| What Builders See | Enforcement Mechanism |
| :--- | :--- |
| Approve your plan | SHA-256 baseline of `roadmap/plan.md`, goals, protected files, and test inventories (`plan.lock.json`) |
| Protect what must not change | Exact SHA-256 hash comparison across matched protected globs and paths |
| Stop AI from weakening tests | Structural JS/TS assertion strictness comparison (comment-stripped scanner) |
| Catch code that drifted from plan | Direct goal-to-file mapping separated from cycle-safe static ES/CJS reverse import graph |
| Launch receipt | Deterministic Markdown and JSON payload sealed with a SHA-256 fingerprint |

### Honest Scope And Limitations

Senior engineers should know exactly what Planlock proves and what it does **not** claim to prove:

1. **Supported test frameworks:** Structural test-integrity checks target JavaScript and TypeScript files using `node:test`, `vitest`, `jest`, and `mocha` (`expect(...).<matcher>` and `assert.<fn>`).
2. **What test-integrity catches:** Deleted test files, added `.skip` / `.only` / `xit` / `fit` guards, dropped strict assertion counts, matcher downgrades (`toBe`, `toEqual`, `toStrictEqual`, `toThrow` downgraded to `toBeDefined`, `toBeTruthy`, or `assert.ok`), and trivial tautologies (`expect(true).toBe(true)`). Legitimate additive strict tests pass without friction.
3. **What structural checks cannot prove:** Static test analysis does **not** execute your test suite and cannot prove that a passing test semantically verifies every business rule. Run `planlock check` alongside your actual test runner (`npm test`).
4. **Direct vs. inferred plan drift:** When a goal changes in `roadmap/plan.md`, Planlock lists `directFiles` (explicitly mapped under that goal) separately from `inferredFiles` (discovered through static relative `import` / `require` statements up to depth 2). Dynamic runtime imports are not resolved.
5. **Zero runtime dependencies:** Verified in CI by asserting `package.json` has `0` entries in `dependencies`.

### Reproducible Benchmark (`npm run bench`)

Measured via [`benchmarks/bench.mjs`](./benchmarks/bench.mjs) (50 iterations over a 36-file fixture containing 25 JS modules, 5 protected files, and 10 test files, Node `v24.22.1`, `win32-x64`):

| Metric | Measured Local Result |
| :--- | :--- |
| Min latency | **21.98 ms** |
| Median (p50) | **26.87 ms** |
| p95 latency | **34.49 ms** |
| LLM API calls | **0** |

Latency varies with local disk speed, OS filesystem caching, and repository file count. Run `npm run bench` to measure on your own hardware.

### Technical Evidence (`Claim -> Source -> Test`)

| Claim | Source File | Verification Test |
| :--- | :--- | :--- |
| SHA-256 plan and protected-file lockfile | [`src/lock.mjs`](./src/lock.mjs) | [`test/lock.test.mjs`](./test/lock.test.mjs) |
| Directory traversal and absolute path rejection | [`src/utils.mjs`](./src/utils.mjs) | [`test/lock.test.mjs`](./test/lock.test.mjs) |
| JS/TS `.skip`, `.only`, weakened matcher, and tautology detection | [`src/test-tamper.mjs`](./src/test-tamper.mjs) | [`test/test-tamper.test.mjs`](./test/test-tamper.test.mjs) |
| Direct vs. inferred static import drift separation (cycle-safe) | [`src/drift.mjs`](./src/drift.mjs) | [`test/drift.test.mjs`](./test/drift.test.mjs) |
| Full check engine, `--allow-test-edit --reason`, and receipts | [`src/check.mjs`](./src/check.mjs), [`src/receipt.mjs`](./src/receipt.mjs) | [`test/check-receipt.test.mjs`](./test/check-receipt.test.mjs) |
| Loopback-only (`127.0.0.1`) live local board server | [`src/board.mjs`](./src/board.mjs) | [`test/board.test.mjs`](./test/board.test.mjs) |
| ReDoS-immune glob matcher, nested `expect()`, regex literals, CLI flags | [`src/utils.mjs`](./src/utils.mjs), [`src/test-tamper.mjs`](./src/test-tamper.mjs) | [`test/hardening.test.mjs`](./test/hardening.test.mjs) |
| End-to-end CLI (`init`, `approve`, `check --json`, `receipt`, `demo`) | [`bin/cli.mjs`](./bin/cli.mjs), [`src/demo.mjs`](./src/demo.mjs) | [`test/cli-demo.test.mjs`](./test/cli-demo.test.mjs) |

---

## License

MIT -- built by [Richard Ewing](https://github.com/Richard-Ewing). See [SECURITY.md](./SECURITY.md) and [CONTRIBUTING.md](./CONTRIBUTING.md).
