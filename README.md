# Planlock

**Have an idea? Build it with AI. Keep it on track.**

[![CI](https://github.com/Richard-Ewing/planlock/actions/workflows/ci.yml/badge.svg)](https://github.com/Richard-Ewing/planlock/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/planlock.svg)](https://www.npmjs.com/package/planlock)
[![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20.0.0-1e3426)](https://github.com/Richard-Ewing/planlock/blob/main/package.json)
[![Zero Dependencies](https://img.shields.io/badge/runtime_dependencies-0-166534)](https://github.com/Richard-Ewing/planlock/blob/main/package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-565249)](https://github.com/Richard-Ewing/planlock/blob/main/LICENSE)

AI coding tools write code fast. They also skip failing tests to turn builds green, rewrite files you told them not to touch, and drift away from the product you actually planned.

**Planlock** is a free, local, Git-native toolkit that locks your approved product plan in Git, blocks edits to protected files, catches weakened or skipped tests, flags code that drifted from your plan, and writes a verifiable launch receipt before anything merges.

No cloud accounts. No subscriptions. Zero LLM calls to verify.

![Planlock Overview: Build products with AI without the chaos](https://raw.githubusercontent.com/Richard-Ewing/planlock/main/docs/assets/planlock-hero.png)

---

## Try It In 10 Seconds

Run the self-contained walkthrough on a sample **AI Work Organizer** app (creates an isolated temp folder, simulates 3 real AI shortcuts, catches them, fixes them, and cleans up):

```bash
npx planlock demo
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

## How It Works (5 Plain Steps)

| Step | What You Do | Command |
| :--- | :--- | :--- |
| **1. Inspect what exists** | Scan your real stack, tests, and sensitive files first | `planlock discover` |
| **2. Pick engineering rules** | Auto-select the right playbooks per goal and per task | `planlock plan` |
| **3. Approve your plan** | Lock goals, checkpoints, protected files, and tests in Git | `planlock approve` |
| **4. Catch AI shortcuts** | Catch weakened tests (JS/TS + Python), protected edits, drift, and reopened checkpoints | `planlock check` |
| **5. Ship with unified proof** | Combine Planlock + optional `agent-ship-guard` scan into 1 PR receipt | `planlock ship` |

Want checks to run automatically on every Git commit?

```bash
npx planlock hook install
```

---

## Automatic Engineering Strategy Per Goal And Per Task

You do not need an engineering degree to know which safety checks a feature needs. Run `planlock plan` and Planlock automatically picks the right playbooks for **each goal** and **each sub-task** based on plain English and linked files:

| Plain-English Goal Or Task | Auto-Selected Playbook | Automatic Checkpoints |
| :--- | :--- | :--- |
| Login, sessions, billing, permissions | **Security + Auth** | Bad-token rejection, protected auth files |
| Databases, migrations, delete safety | **Data + Recovery** | Delete-guard tests, rollback check |
| Screens, forms, dashboards, layouts | **UI + Accessibility** | Empty/error states, mobile & keyboard check |
| Endpoints, webhooks, CLIs, workers | **API + Reliability** | Structured fail-closed errors, contract check |
| Prompts, RAG, scoring, agents | **AI + Evaluation** | Real sample cases, model-down fallback |
| Wording, typos, README updates | **Light Copy + Docs** | Skips heavy checks (**0** fake paperwork) |

Checkpoints enforce a retry cap (`maxRetries: 3` -> escalates to a human instead of looping endlessly) and **automatically reopen** (`CHECKPOINT_REOPENED`) if an upstream goal drifts or a linked file is modified.

---

## Optional Local Visual Board (`localhost:4173`)

Prefer seeing your plan, checks, and launch receipt in a calm browser view instead of raw terminal output? Launch the interactive FocusBoard sample board in **1** command (auto-opens your browser, cleans up when stopped):

```bash
npx planlock board --demo
```

Or run it against your own repository (add `--no-open` on headless machines):

```bash
npx planlock board
```

`planlock board` binds strictly to `127.0.0.1` (loopback only) and reads directly from your repository's real `roadmap/plan.md` and `plan.lock.json` files:

### Live Strategy Tab (Per-Goal & Per-Task Engineering Playbooks + Checkpoints)

![Live screenshot of planlock board Strategy tab showing explainable engineering playbooks and checkpoints](https://raw.githubusercontent.com/Richard-Ewing/planlock/main/docs/assets/planlock-strategy-live.png)

### Live Board (Guardrails Verified + Launch Receipt Evidence)

![Live screenshot of planlock board running locally on 127.0.0.1](https://raw.githubusercontent.com/Richard-Ewing/planlock/main/docs/assets/planlock-board-live.png)

---

## Works Underneath Every AI Coding Tool

Planlock does not replace your coding agent or your spec framework. It sits underneath them inside Git so every tool obeys the same locked rules:

- **Coding agents:** Claude Code, Cursor, GitHub Copilot, OpenAI Codex, and Google Antigravity (including Antigravity Orchestrator).
- **Planning and review workflows:** Pairs cleanly underneath `github/spec-kit`, `Fission-AI/OpenSpec`, and `garrytan/gstack`.
- **Drop-in agent skills:** `planlock init` installs four reusable workflow files under `.planlock/skills/` (`/roadmap`, `/plan`, `/check`, `/ship`).

### Run Automatically In GitHub Actions

```yaml
- name: Verify approved plan and guardrails
  run: npx --yes planlock check
```

Need to intentionally rewrite a test suite? Record an explicit human override in your receipt instead of bypassing checks silently:

```bash
npx planlock check --allow-test-edit --reason "Updating test spec for approved Goal 2 change"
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

1. **Supported test frameworks:** Structural test-integrity checks target JavaScript/TypeScript (`node:test`, `vitest`, `jest`, `mocha`) and Python (`pytest`, `unittest` in `test_*.py` / `*_test.py`).
2. **What test-integrity catches:** Deleted test files, added `.skip` / `.only` / `xit` / `fit` guards, dropped strict assertion counts, matcher downgrades (`toBe`, `toEqual`, `toStrictEqual`, `toThrow` downgraded to `toBeDefined`, `toBeTruthy`, or `assert.ok`), and trivial tautologies (`expect(true).toBe(true)`). Legitimate additive strict tests pass without friction.
3. **What structural checks cannot prove:** Static test analysis does **not** execute your test suite and cannot prove that a passing test semantically verifies every business rule. Run `planlock check` alongside your actual test runner (`npm test`).
4. **Direct vs. inferred plan drift:** When a goal changes in `roadmap/plan.md`, Planlock lists `directFiles` (explicitly mapped under that goal) separately from `inferredFiles` (discovered through static relative `import` / `require` statements up to depth 2). Dynamic runtime imports are not resolved.
5. **Zero runtime dependencies:** Verified in CI by asserting `package.json` has `0` entries in `dependencies`.

### Reproducible Benchmark (`npm run bench`)

Measured via [`benchmarks/bench.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/benchmarks/bench.mjs) (50 iterations over a 36-file fixture containing 25 JS modules, 5 protected files, and 10 test files, Node `v24.22.1`, `win32-x64`):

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
| Repository stack, test, and sensitive-file discovery | [`src/discover.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/discover.mjs) | [`test/v12-strategy-checkpoints.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/v12-strategy-checkpoints.test.mjs) |
| Automatic per-goal & per-task engineering playbooks (**6** profiles) | [`src/strategy.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/strategy.mjs) | [`test/v12-strategy-checkpoints.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/v12-strategy-checkpoints.test.mjs) |
| Intelligent checkpoints (retry cap escalation + auto-reopen on drift) | [`src/checkpoints.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/checkpoints.mjs) | [`test/v12-strategy-checkpoints.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/v12-strategy-checkpoints.test.mjs) |
| Unified `planlock ship` handoff to `agent-ship-guard` | [`src/ship-guard-bridge.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/ship-guard-bridge.mjs) | [`test/v12-strategy-checkpoints.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/v12-strategy-checkpoints.test.mjs) |
| SHA-256 plan and protected-file lockfile | [`src/lock.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/lock.mjs) | [`test/lock.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/lock.test.mjs) |
| Directory traversal and absolute path rejection | [`src/utils.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/utils.mjs) | [`test/lock.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/lock.test.mjs) |
| JS/TS & Python `pytest` test-tamper detection | [`src/test-tamper.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/test-tamper.mjs) | [`test/test-tamper.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/test-tamper.test.mjs) |
| Direct vs. inferred static import drift separation (cycle-safe) | [`src/drift.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/drift.mjs) | [`test/drift.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/drift.test.mjs) |
| Git pre-commit hook installer (worktree + `npx` fallback) | [`src/hook.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/hook.mjs) | [`test/hook.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/hook.test.mjs) |
| Full check engine, `--allow-test-edit --reason`, and receipts | [`src/check.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/check.mjs), [`src/receipt.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/receipt.mjs) | [`test/check-receipt.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/check-receipt.test.mjs) |
| Loopback-only (`127.0.0.1`) live local board server | [`src/board.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/board.mjs) | [`test/board.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/board.test.mjs) |
| ReDoS-immune glob matcher, nested `expect()`, regex literals, CLI flags | [`src/utils.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/utils.mjs), [`src/test-tamper.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/test-tamper.mjs) | [`test/hardening.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/hardening.test.mjs) |
| End-to-end CLI (`init`, `approve`, `check --json`, `receipt`, `demo`) | [`bin/cli.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/bin/cli.mjs), [`src/demo.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/src/demo.mjs) | [`test/cli-demo.test.mjs`](https://github.com/Richard-Ewing/planlock/blob/main/test/cli-demo.test.mjs) |

---

## License

MIT -- built by [Richard Ewing](https://github.com/Richard-Ewing). See [SECURITY.md](https://github.com/Richard-Ewing/planlock/blob/main/SECURITY.md) and [CONTRIBUTING.md](https://github.com/Richard-Ewing/planlock/blob/main/CONTRIBUTING.md).
