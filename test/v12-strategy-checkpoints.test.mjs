import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  approvePlan,
  buildPlanStrategy,
  createDemoWorkspace,
  discoverRepository,
  parsePlanMarkdown,
  runCheck,
  runShipGate,
  selectEngineeringStrategy,
  startBoardServer,
  updateCheckpointStatus,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '..', 'bin', 'cli.mjs');

test('discoverRepository detects stack, tests, sensitive files, and unknowns', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-discover-'));
  try {
    fs.mkdirSync(path.join(dir, 'src/auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'sample', dependencies: { next: '16.0.0', stripe: '17.0.0' } })
    );
    fs.writeFileSync(path.join(dir, 'src/auth/session.js'), 'export const check = () => true;\n');
    fs.writeFileSync(path.join(dir, 'tests/test_billing.py'), 'def test_ok():\n    assert 1 == 1\n');

    const report = discoverRepository(dir);
    assert.ok(report.stack.includes('Node.js'));
    assert.ok(report.stack.includes('Next.js'));
    assert.ok(report.stack.includes('Stripe'));
    assert.ok(report.stack.includes('Python'));
    assert.strictEqual(report.testFileCount, 1);
    assert.ok(report.suggestedProtectedFiles.includes('src/auth/session.js'));
    assert.ok(report.unknowns.some((u) => u.includes('No product plan found')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('selectEngineeringStrategy picks right disciplines per goal/task and skips heavy checks for copy fixes', () => {
  const authStrat = selectEngineeringStrategy('Add user login and Stripe checkout billing', ['src/auth/login.js']);
  assert.ok(authStrat.playbookIds.includes('security-auth'));
  assert.ok(authStrat.disciplines.includes('Threat Modeling'));

  const uiStrat = selectEngineeringStrategy('Redesign mobile dashboard screen', ['src/ui/dashboard.tsx']);
  assert.ok(uiStrat.playbookIds.includes('ui-ux'));
  assert.ok(uiStrat.disciplines.includes('Accessibility'));

  const copyStrat = selectEngineeringStrategy('Fix button wording typo in README docs', ['README.md']);
  assert.deepStrictEqual(copyStrat.playbookIds, ['light-copy']);
  assert.ok(!copyStrat.disciplines.includes('Threat Modeling'));
});

test('buildPlanStrategy resolves distinct engineering types per sub-task inside one goal', () => {
  const md = `# Team App

## Goals
- [G1] Build paid team dashboard
  - Files: src/auth/billing.js, src/ui/dashboard.js
  - Task [G1-T1]: Verify Stripe subscription webhook signature | Files: src/auth/billing.js
  - Task [G1-T2]: Render responsive team usage screen | Files: src/ui/dashboard.js
  - Task [G1-T3]: Update FAQ copy wording | Files: docs/faq.md
`;
  const plan = parsePlanMarkdown(md);
  const strat = buildPlanStrategy(plan);

  assert.strictEqual(strat.goals.length, 1);
  const tasks = strat.goals[0].tasks;
  assert.strictEqual(tasks.length, 3);
  assert.ok(tasks[0].strategy.playbookIds.includes('security-auth'));
  assert.ok(tasks[1].strategy.playbookIds.includes('ui-ux'));
  assert.deepStrictEqual(tasks[2].strategy.playbookIds, ['light-copy']);
});

test('checkpoints automatically reopen on goal drift and escalate after hitting maxRetries cap', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-cp-'));
  try {
    createDemoWorkspace(dir, { withIssues: false });

    // Clean check: G2-CP1 is passed
    const clean = runCheck(dir);
    assert.strictEqual(clean.status, 'PASS');
    const cp2 = clean.checkpoints.find((c) => c.id === 'G2-CP1');
    assert.strictEqual(cp2.status, 'passed');

    // Drift Goal 2 -> G2-CP1 must reopen automatically
    const planFile = path.join(dir, 'roadmap/plan.md');
    const original = fs.readFileSync(planFile, 'utf8');
    fs.writeFileSync(
      planFile,
      original.replace('Pick top 3 morning priorities automatically with AI ranking', 'Rank top 5 tasks by deadline'),
      'utf8'
    );
    const drifted = runCheck(dir);
    assert.ok(drifted.findings.some((f) => f.code === 'CHECKPOINT_REOPENED' && f.checkpointId === 'G2-CP1'));

    // Restore plan and test retry cap escalation (3 failures -> escalated -> BLOCKED)
    fs.writeFileSync(planFile, original, 'utf8');
    approvePlan(dir);
    updateCheckpointStatus(dir, 'G1-CP1', false, 'Attempt 1 failed');
    updateCheckpointStatus(dir, 'G1-CP1', false, 'Attempt 2 failed');
    const escalated = updateCheckpointStatus(dir, 'G1-CP1', false, 'Attempt 3 failed');
    assert.strictEqual(escalated.status, 'escalated');
    assert.strictEqual(escalated.retries, 3);

    const afterEscalation = runCheck(dir);
    assert.strictEqual(afterEscalation.status, 'BLOCKED');
    assert.strictEqual(afterEscalation.passedChecks, 3);
    assert.strictEqual(afterEscalation.goals.find((g) => g.id === 'G1').state, 'blocked');
    assert.ok(afterEscalation.findings.some((f) => f.code === 'CHECKPOINT_ESCALATED'));

    // Passing after escalation resets retries and clears escalationReason
    const recovered = updateCheckpointStatus(dir, 'G1-CP1', true, 'Fixed by human');
    assert.strictEqual(recovered.status, 'passed');
    assert.strictEqual(recovered.retries, 0);
    assert.strictEqual(recovered.escalationReason, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runShipGate composes planlock + agent-ship-guard cleanly and blocks traversal outPath', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-ship-'));
  try {
    createDemoWorkspace(dir, { withIssues: false });

    // 1. Clean run skipping external binary
    const skipped = runShipGate(dir, { skipShipGuard: true, outPath: 'roadmap/ship-receipt.md' });
    assert.strictEqual(skipped.overallStatus, 'PASS');
    assert.strictEqual(skipped.shipGuard.status, 'SKIPPED');
    assert.ok(fs.existsSync(path.join(dir, 'roadmap/ship-receipt.md')));

    // 2. Reject path traversal in outPath
    assert.throws(() => runShipGate(dir, { skipShipGuard: true, outPath: '../escape.md' }), /escapes repository root/);

    // 3. Real handoff against array-shaped agent-ship-guard JSON payload (blockers + warnings)
    const arrayGuard = path.join(dir, 'array-ship-guard.mjs');
    fs.writeFileSync(
      arrayGuard,
      `console.log(JSON.stringify({ scannedFiles: 4, durationMs: 2.1, blockers: [{ ruleId: 'SEC_TEST', severity: 'BLOCK', file: 'src/a.js', line: 1, message: 'Test blocker' }], warnings: [{ ruleId: 'SLOP_PHRASE', severity: 'WARN', file: 'README.md', line: 2, message: 'Test warn' }], findings: [{ ruleId: 'SEC_TEST', severity: 'BLOCK', file: 'src/a.js', line: 1, message: 'Test blocker' }, { ruleId: 'SLOP_PHRASE', severity: 'WARN', file: 'README.md', line: 2, message: 'Test warn' }] })); process.exit(1);\n`
    );
    const blocked = runShipGate(dir, { shipGuardBin: arrayGuard });
    assert.strictEqual(blocked.overallStatus, 'BLOCKED');
    assert.strictEqual(blocked.shipGuard.executed, true);
    assert.strictEqual(blocked.shipGuard.status, 'BLOCKED');
    assert.strictEqual(blocked.shipGuard.blockers, 1);
    assert.strictEqual(blocked.shipGuard.warnings, 1);
    assert.strictEqual(blocked.shipGuard.findings.length, 2);
    assert.ok(blocked.markdown.includes('Hold Launch (1 blocked check(s))'));
    assert.ok(blocked.markdown.includes('Delivery Safety Scan'));

    // 3b. Array-shaped warning-only payload maps to WARN (not ERROR)
    const warnGuard = path.join(dir, 'warn-ship-guard.mjs');
    fs.writeFileSync(
      warnGuard,
      `console.log(JSON.stringify({ scannedFiles: 4, durationMs: 1.4, blockers: [], warnings: [{ ruleId: 'SLOP_PHRASE', severity: 'WARN', file: 'README.md', line: 2, message: 'Test warn' }], findings: [{ ruleId: 'SLOP_PHRASE', severity: 'WARN', file: 'README.md', line: 2, message: 'Test warn' }] })); process.exit(0);\n`
    );
    const warned = runShipGate(dir, { shipGuardBin: warnGuard });
    assert.strictEqual(warned.overallStatus, 'WARN');
    assert.strictEqual(warned.shipGuard.status, 'WARN');
    assert.strictEqual(warned.shipGuard.blockers, 0);
    assert.strictEqual(warned.shipGuard.warnings, 1);
    assert.strictEqual(warned.shipGuard.findings.length, 1);

    // 4. Fail closed on malformed/null JSON output from external ship-guard
    const badGuard = path.join(dir, 'bad-ship-guard.mjs');
    fs.writeFileSync(badGuard, 'console.log("null");\n');
    const failedClosed = runShipGate(dir, { shipGuardBin: badGuard });
    assert.strictEqual(failedClosed.overallStatus, 'BLOCKED');
    assert.strictEqual(failedClosed.shipGuard.status, 'ERROR');
    assert.strictEqual(failedClosed.combinedBlocked, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI discover, plan, checkpoint, ship, and board Strategy tab work end-to-end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-v12-cli-'));
  let handle;
  try {
    createDemoWorkspace(dir, { withIssues: false });

    const disc = JSON.parse(execFileSync(process.execPath, [cliPath, 'discover', '--dir', dir, '--json'], { encoding: 'utf8' }));
    assert.strictEqual(disc.artifacts.hasLock, true);

    const planStrat = JSON.parse(execFileSync(process.execPath, [cliPath, 'plan', '--dir', dir, '--json'], { encoding: 'utf8' }));
    assert.strictEqual(planStrat.goalCount, 3);
    assert.ok(planStrat.goals[2].strategy.labels.includes('Security + Auth'));

    const cpPass = JSON.parse(
      execFileSync(process.execPath, [cliPath, 'checkpoint', 'pass', 'G1-CP1', '--dir', dir, '--json'], { encoding: 'utf8' })
    );
    assert.strictEqual(cpPass.status, 'passed');

    const shipProc = spawnSync(process.execPath, [cliPath, 'ship', '--dir', dir, '--skip-ship-guard', '--json'], {
      encoding: 'utf8',
    });
    assert.strictEqual(shipProc.status, 0);
    const shipJson = JSON.parse(shipProc.stdout);
    assert.strictEqual(shipJson.overallStatus, 'PASS');

    const pkgVersion = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')).version;
    handle = await startBoardServer(dir, { port: 0 });
    const html = await (await fetch(handle.url + '/', { headers: { Connection: 'close' } })).text();
    assert.ok(html.includes(`Planlock v${pkgVersion}`));
    assert.ok(html.includes('Selected Engineering Types (Plain-English "Why")'));
    assert.ok(html.includes('Security + Auth'));
    assert.ok(html.includes('If skipped:'));
  } finally {
    if (handle) await handle.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
