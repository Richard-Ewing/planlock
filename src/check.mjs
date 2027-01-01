import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { evaluateCheckpoints } from './checkpoints.mjs';
import { detectPlanDrift } from './drift.mjs';
import { appendLockActivity, readLockFile } from './lock.mjs';
import { loadConfig, readPlanFromRepo } from './plan.mjs';
import { buildPlanStrategy } from './strategy.mjs';
import { analyzeTestSource, detectTestTampering } from './test-tamper.mjs';
import { matchesAnyGlob, sha256File, walkRepoFiles } from './utils.mjs';

/**
 * Run all deterministic Planlock checks against the repository:
 *   1. Approved plan baseline exists
 *   2. Protected files are unchanged
 *   3. JS/TS tests have not been skipped, deleted, or weakened
 *   4. Plan alignment & drift (separating direct vs. inferred files)
 */
export function runCheck(repoRoot, options = {}) {
  const startedAt = performance.now();
  const rootAbs = path.resolve(repoRoot);
  const cfg = loadConfig(rootAbs);

  const planRes = readPlanFromRepo(rootAbs, cfg);
  const lockRes = readLockFile(rootAbs, cfg);

  if (!planRes.exists || !planRes.plan) {
    return {
      status: 'BLOCKED',
      blockedCount: 1,
      warningCount: 0,
      passedChecks: 0,
      totalChecks: 4,
      durationMs: Number((performance.now() - startedAt).toFixed(2)),
      checkedAt: new Date().toISOString(),
      planTitle: 'Missing Plan',
      checks: [
        { id: 'protected', label: 'Protected files unchanged', passed: false },
        { id: 'tests', label: 'Tests intact (no skipped or weakened checks)', passed: false },
        { id: 'drift', label: 'Code aligned with approved plan goals', passed: false },
        { id: 'baseline', label: 'Approved plan baseline up to date', passed: false },
      ],
      findings: [
        {
          code: 'PLAN_MISSING',
          severity: 'blocked',
          file: planRes.planPath,
          title: 'No product plan found',
          detail: `Expected ${planRes.planPath}. Run "planlock init" to create your starter plan.`,
        },
      ],
      drift: { planChanged: false, driftedGoals: [], directFiles: [], inferredFiles: [] },
      goals: [],
      protectedCount: 0,
      testCount: 0,
      override: null,
    };
  }

  if (!lockRes.exists || !lockRes.lock) {
    return {
      status: 'BLOCKED',
      blockedCount: 1,
      warningCount: 0,
      passedChecks: 0,
      totalChecks: 4,
      durationMs: Number((performance.now() - startedAt).toFixed(2)),
      checkedAt: new Date().toISOString(),
      planTitle: planRes.plan.title,
      checks: [
        { id: 'protected', label: 'Protected files unchanged', passed: false },
        { id: 'tests', label: 'Tests intact (no skipped or weakened checks)', passed: false },
        { id: 'drift', label: 'Code aligned with approved plan goals', passed: false },
        { id: 'baseline', label: 'Approved plan baseline up to date', passed: false },
      ],
      findings: [
        {
          code: 'LOCK_MISSING',
          severity: 'blocked',
          file: lockRes.lockPath,
          title: 'Plan has not been approved yet',
          detail: `Run "planlock approve" to lock ${planRes.planPath} before letting AI build.`,
        },
      ],
      drift: { planChanged: false, driftedGoals: [], directFiles: [], inferredFiles: [] },
      goals: planRes.plan.goals,
      protectedCount: 0,
      testCount: 0,
      override: null,
    };
  }

  const lock = lockRes.lock;
  const plan = planRes.plan;
  const allFiles = walkRepoFiles(rootAbs);
  const findings = [];
  const allowTestEdit = Boolean(options.allowTestEdit);
  const overrideReason = String(options.reason || '').trim();

  if (allowTestEdit && !overrideReason) {
    throw new Error('--allow-test-edit requires --reason "<why the test change is intentional>"');
  }

  // Check 1: Protected files (non-test files locked by exact SHA-256)
  // Test files are verified by Check 2 so legitimate additive tests pass while weakening/skipping blocks.
  const testGlobs = lock.testGlobs || cfg.testGlobs;
  let protectedClean = true;
  const protectedEntries = Object.entries(lock.protectedFiles || {});

  for (const [rel, expectedHash] of protectedEntries) {
    if (matchesAnyGlob(rel, testGlobs)) continue;
    const abs = path.join(rootAbs, rel);
    if (!fs.existsSync(abs)) {
      protectedClean = false;
      findings.push({
        code: 'PROTECTED_FILE_DELETED',
        severity: 'blocked',
        file: rel,
        title: 'Stopped deletion of a protected file',
        detail: `Protected file ${rel} was deleted. Restore it or re-run "planlock approve".`,
      });
      continue;
    }
    const currentHash = sha256File(abs);
    if (currentHash !== expectedHash) {
      protectedClean = false;
      findings.push({
        code: 'PROTECTED_FILE_MODIFIED',
        severity: 'blocked',
        file: rel,
        title: 'Stopped edit to a protected file',
        detail: `${rel} was marked as protected when you approved your plan. Revert the edit or explicitly re-approve.`,
      });
    }
  }

  // Check 2: Test integrity guard (JS/TS node:test, vitest, jest, mocha)
  let testsClean = true;
  const testEntries = Object.entries(lock.testBaselines || {});
  const overriddenTestFindings = [];

  for (const [rel, baselineObj] of testEntries) {
    const abs = path.join(rootAbs, rel);
    if (!fs.existsSync(abs)) {
      const issues = detectTestTampering(rel, baselineObj.inventory, null);
      if (allowTestEdit) {
        overriddenTestFindings.push(...issues);
      } else {
        testsClean = false;
        findings.push(...issues);
      }
      continue;
    }

    const currentHash = sha256File(abs);
    if (currentHash === baselineObj.sha256) continue;

    const currentInventory = analyzeTestSource(fs.readFileSync(abs, 'utf8'), rel);
    const issues = detectTestTampering(rel, baselineObj.inventory, currentInventory);
    if (issues.length > 0) {
      if (allowTestEdit) {
        overriddenTestFindings.push(...issues);
      } else {
        testsClean = false;
        findings.push(...issues);
      }
    }
  }

  // Check 3: Plan drift (direct goal-mapped files vs. inferred static import neighbors)
  const drift = detectPlanDrift(rootAbs, lock, plan, allFiles);
  let driftClean = true;
  if (drift.driftedGoals.length > 0) {
    driftClean = false;
    for (const dg of drift.driftedGoals) {
      findings.push({
        code: 'PLAN_DRIFT_DETECTED',
        severity: options.strictDrift ? 'blocked' : 'warning',
        file: dg.directFiles[0] || planRes.planPath,
        goalId: dg.id,
        title: 'Caught code that no longer matches your plan',
        detail: `Goal ${dg.id} was ${dg.changeType}. Re-check ${dg.directFiles.length} direct file(s) and ${dg.inferredFiles.length} connected importing file(s), then run "planlock approve".`,
        directFiles: dg.directFiles,
        inferredFiles: dg.inferredFiles,
      });
    }
  }

  // Check 4: Plan approval hash consistency (detect unapproved non-goal edits to roadmap/plan.md)
  let lockHashClean = true;
  if (lock.planHash !== plan.planHash && drift.driftedGoals.length === 0) {
    lockHashClean = false;
    findings.push({
      code: 'PLAN_TEXT_UNAPPROVED',
      severity: 'warning',
      file: planRes.planPath,
      title: 'Plan text changed since last approval',
      detail: `${planRes.planPath} was edited after locking. Run "planlock approve" once you are happy with the update.`,
    });
  }

  // Evaluate first-class checkpoints (auto-reopen passed checkpoints impacted by drift/blocked edits)
  const cpEval = evaluateCheckpoints(lock, plan, drift, findings);
  findings.push(...cpEval.findings);
  const checkpointsClean = !cpEval.findings.some((f) => f.severity === 'blocked');
  const strategy = buildPlanStrategy(plan);
  const strategyByGoalId = new Map(strategy.goals.map((sg) => [sg.id, sg]));

  const blockedCount = findings.filter((f) => f.severity === 'blocked').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;

  const passedChecks =
    (protectedClean ? 1 : 0) +
    (testsClean ? 1 : 0) +
    (driftClean ? 1 : 0) +
    (lockHashClean && checkpointsClean ? 1 : 0);

  const status = blockedCount > 0 ? 'BLOCKED' : warningCount > 0 ? 'WARN' : 'PASS';
  const durationMs = Number((performance.now() - startedAt).toFixed(2));

  // Build per-goal status + auto-selected engineering types for plain-English board and CLI display
  const driftedIds = new Set(drift.driftedGoals.map((d) => d.id));
  const blockedFiles = new Set(
    findings.filter((f) => f.severity === 'blocked' && !f.goalId).map((f) => f.file)
  );
  const blockedGoalIds = new Set(
    findings.filter((f) => f.severity === 'blocked' && f.goalId).map((f) => f.goalId)
  );

  const goals = plan.goals.map((g) => {
    let state = 'on-track';
    if (blockedGoalIds.has(g.id) || g.files.some((f) => blockedFiles.has(f))) {
      state = 'blocked';
    } else if (driftedIds.has(g.id)) {
      state = 'check-needed';
    } else if (g.status === 'completed' || g.status === 'done') {
      state = 'completed';
    }
    const sg = strategyByGoalId.get(g.id);
    const goalCheckpoints = cpEval.checkpoints.filter((c) => c.goalId === g.id);
    return {
      id: g.id,
      title: g.title,
      files: g.files,
      state,
      engineeringTypes: sg ? sg.strategy.labels : [],
      tasks: sg ? sg.tasks : [],
      checkpoints: goalCheckpoints,
    };
  });

  const result = {
    status,
    blockedCount,
    warningCount,
    passedChecks,
    totalChecks: 4,
    durationMs,
    checkedAt: new Date().toISOString(),
    planPath: planRes.planPath,
    lockPath: lockRes.lockPath,
    planTitle: plan.title,
    planSummary: plan.summary,
    planHash: plan.planHash,
    lockedPlanHash: lock.planHash,
    approvedAt: lock.approvedAt,
    protectedFiles: Object.keys(lock.protectedFiles || {}),
    protectedCount: Object.keys(lock.protectedFiles || {}).length,
    testCount: testEntries.length,
    goals,
    strategy,
    checkpoints: cpEval.checkpoints,
    checks: [
      { id: 'protected', label: 'Protected files unchanged', passed: protectedClean },
      { id: 'tests', label: 'Tests intact (no skipped or weakened checks)', passed: testsClean },
      { id: 'drift', label: 'Code aligned with approved plan goals', passed: driftClean },
      {
        id: 'baseline',
        label: 'Approved plan baseline and checkpoints healthy',
        passed: lockHashClean && checkpointsClean,
      },
    ],
    findings,
    drift,
    override: allowTestEdit
      ? {
          allowTestEdit: true,
          reason: overrideReason,
          overriddenCount: overriddenTestFindings.length,
        }
      : null,
  };

  if (options.recordActivity) {
    appendLockActivity(
      rootAbs,
      {
        kind: status === 'PASS' ? 'ok' : status === 'WARN' ? 'warn' : 'blocked',
        label:
          status === 'PASS'
            ? 'All checks passed'
            : `${blockedCount} blocked, ${warningCount} warning`,
        detail: `Verified in ${durationMs} ms`,
      },
      cfg
    );
  }

  return result;
}
