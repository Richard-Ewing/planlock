import fs from 'node:fs';
import path from 'node:path';
import { buildBaselineCheckpoints, recordCheckpointAttempt } from './checkpoints.mjs';
import { loadConfig, readPlanFromRepo } from './plan.mjs';
import { buildPlanStrategy } from './strategy.mjs';
import { analyzeTestSource } from './test-tamper.mjs';
import {
  matchesAnyGlob,
  resolveSafeRepoPath,
  sha256File,
  walkRepoFiles,
} from './utils.mjs';

export function readLockFile(repoRoot, config = null) {
  const cfg = config || loadConfig(repoRoot);
  const { absPath, relPath } = resolveSafeRepoPath(repoRoot, cfg.lockPath);
  if (!fs.existsSync(absPath)) {
    return { exists: false, lockPath: relPath, lock: null };
  }
  const lock = JSON.parse(fs.readFileSync(absPath, 'utf8'));
  return { exists: true, lockPath: relPath, lock };
}

export function appendLockActivity(repoRoot, entry, config = null) {
  const cfg = config || loadConfig(repoRoot);
  const { exists, lock } = readLockFile(repoRoot, cfg);
  if (!exists || !lock) return;
  const history = Array.isArray(lock.activity) ? lock.activity : [];
  history.unshift({
    at: new Date().toISOString(),
    kind: entry.kind || 'info',
    label: entry.label || '',
    detail: entry.detail || '',
  });
  lock.activity = history.slice(0, 25);
  const { absPath } = resolveSafeRepoPath(repoRoot, cfg.lockPath);
  fs.writeFileSync(absPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
}

/**
 * Approve and cryptographically lock the current roadmap/plan.md, protected files,
 * and baseline JS/TS test assertion inventories into plan.lock.json.
 */
export function approvePlan(repoRoot, options = {}) {
  const rootAbs = path.resolve(repoRoot);
  const cfg = loadConfig(rootAbs);
  const { exists, planPath, plan } = readPlanFromRepo(rootAbs, cfg);

  if (!exists || !plan) {
    throw new Error(`No plan found at ${planPath}. Run "planlock init" first.`);
  }

  const allFiles = walkRepoFiles(rootAbs);
  const lockPathRel = resolveSafeRepoPath(rootAbs, cfg.lockPath).relPath;

  // Resolve protected files (excluding plan.lock.json itself from self-hashing)
  const protectedGlobs = (plan.protectedFiles || []).filter((p) => p !== lockPathRel);
  const protectedHashes = {};
  for (const rel of allFiles) {
    if (rel === lockPathRel) continue;
    if (matchesAnyGlob(rel, protectedGlobs)) {
      const abs = path.join(rootAbs, rel);
      protectedHashes[rel] = sha256File(abs);
    }
  }

  // Also explicitly check direct literal protected file paths even if outside typical walk
  for (const pat of protectedGlobs) {
    if (!pat.includes('*') && !pat.includes('?')) {
      const { absPath, relPath } = resolveSafeRepoPath(rootAbs, pat);
      if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
        protectedHashes[relPath] = sha256File(absPath);
      }
    }
  }

  // Capture structural test baselines for all matching JS/TS test files
  const testBaselines = {};
  for (const rel of allFiles) {
    if (matchesAnyGlob(rel, cfg.testGlobs)) {
      const abs = path.join(rootAbs, rel);
      const source = fs.readFileSync(abs, 'utf8');
      testBaselines[rel] = {
        sha256: sha256File(abs),
        inventory: analyzeTestSource(source, rel),
      };
    }
  }

  // Preserve previous activity log if updating an existing lock
  const prev = readLockFile(rootAbs, cfg);
  const prevActivity = prev.exists && Array.isArray(prev.lock?.activity) ? prev.lock.activity : [];
  const now = new Date().toISOString();

  const strategy = buildPlanStrategy(plan);
  const checkpoints = buildBaselineCheckpoints(plan);

  const lockData = {
    schemaVersion: 2,
    approvedAt: now,
    approvedBy: options.approvedBy || process.env.USER || process.env.USERNAME || 'human',
    planPath,
    title: plan.title,
    summary: plan.summary,
    planHash: plan.planHash,
    goals: plan.goals.map((g) => ({
      id: g.id,
      title: g.title,
      files: g.files,
      tasks: g.tasks || [],
      status: g.status,
      hash: g.hash,
    })),
    strategy,
    checkpoints,
    protectedGlobs,
    protectedFiles: protectedHashes,
    writableScope: plan.writableScope || [],
    testGlobs: cfg.testGlobs,
    testBaselines,
    activity: [
      {
        at: now,
        kind: 'ok',
        label: 'Plan approved and locked',
        detail: `${plan.goals.length} goals, ${checkpoints.length} checkpoints, ${Object.keys(protectedHashes).length} protected files`,
      },
      ...prevActivity,
    ].slice(0, 25),
  };

  const { absPath: lockAbs } = resolveSafeRepoPath(rootAbs, cfg.lockPath);
  fs.writeFileSync(lockAbs, JSON.stringify(lockData, null, 2) + '\n', 'utf8');

  return {
    lockPath: lockPathRel,
    lock: lockData,
  };
}

// Developer-friendly alias matching the CLI alias
export const lockPlan = approvePlan;

/**
 * Update a single checkpoint's pass/fail outcome inside plan.lock.json (enforcing maxRetries escalation).
 */
export function updateCheckpointStatus(repoRoot, checkpointId, passed, evidence = '') {
  const rootAbs = path.resolve(repoRoot);
  const cfg = loadConfig(rootAbs);
  const { exists, lockPath, lock } = readLockFile(rootAbs, cfg);
  if (!exists || !lock) {
    throw new Error(`No lockfile found at ${lockPath}. Run "planlock approve" first.`);
  }
  if (!Array.isArray(lock.checkpoints)) {
    lock.checkpoints = [];
  }
  const targetId = String(checkpointId || '').trim().toUpperCase();
  const idx = lock.checkpoints.findIndex((c) => String(c.id).toUpperCase() === targetId);
  if (idx === -1) {
    throw new Error(`Checkpoint not found: ${checkpointId}`);
  }
  const updated = recordCheckpointAttempt(lock.checkpoints[idx], Boolean(passed), evidence);
  lock.checkpoints[idx] = updated;
  const history = Array.isArray(lock.activity) ? lock.activity : [];
  history.unshift({
    at: new Date().toISOString(),
    kind: updated.status === 'passed' ? 'ok' : updated.status === 'escalated' ? 'blocked' : 'warn',
    label: `Checkpoint ${updated.id}: ${updated.status}`,
    detail: updated.escalationReason || updated.title,
  });
  lock.activity = history.slice(0, 25);

  const { absPath } = resolveSafeRepoPath(rootAbs, cfg.lockPath);
  fs.writeFileSync(absPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  return updated;
}
