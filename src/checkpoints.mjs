import { selectEngineeringStrategy } from './strategy.mjs';

/**
 * First-class Intelligent Checkpoints engine:
 *   - Supports explicit checkpoints defined in roadmap/plan.md OR auto-derived checkpoints
 *     from each goal's selected engineering playbooks.
 *   - Enforces retry caps (maxRetries, default 3) so AI agents never loop forever on a broken fix.
 *   - Automatically reopens previously "passed" checkpoints when their goal drifts or linked files
 *     fail protected/test checks ("change-impact reopening").
 */

export const DEFAULT_MAX_RETRIES = 3;

export function buildBaselineCheckpoints(plan) {
  const checkpoints = [];

  for (const g of plan?.goals || []) {
    if (Array.isArray(g.checkpoints) && g.checkpoints.length > 0) {
      for (let i = 0; i < g.checkpoints.length; i++) {
        const cp = g.checkpoints[i];
        checkpoints.push({
          id: cp.id || `${g.id}-CP${i + 1}`,
          goalId: g.id,
          title: cp.title,
          verify: cp.verify || 'planlock check',
          maxRetries: Number.isInteger(cp.maxRetries) && cp.maxRetries > 0 ? cp.maxRetries : DEFAULT_MAX_RETRIES,
          retries: Number.isInteger(cp.retries) && cp.retries >= 0 ? cp.retries : 0,
          status: cp.status || (g.status === 'completed' ? 'passed' : 'pending'),
          files: [...new Set(g.files || [])],
          source: 'explicit',
        });
      }
    } else {
      const strat = selectEngineeringStrategy(g.title, g.files || []);
      for (let i = 0; i < strat.suggestedCheckpoints.length; i++) {
        const sc = strat.suggestedCheckpoints[i];
        checkpoints.push({
          id: `${g.id}-CP${i + 1}`,
          goalId: g.id,
          playbookId: sc.playbookId,
          title: sc.title,
          verify: sc.verify,
          maxRetries: sc.maxRetries || DEFAULT_MAX_RETRIES,
          retries: 0,
          status: g.status === 'completed' ? 'passed' : 'pending',
          files: [...new Set(g.files || [])],
          source: 'strategy',
        });
      }
    }
  }

  return checkpoints;
}

/**
 * Record a checkpoint attempt outcome and enforce the retry cap (escalating to human on overflow).
 */
export function recordCheckpointAttempt(checkpoint, passed, evidence = '') {
  const next = { ...checkpoint };
  next.lastCheckedAt = new Date().toISOString();
  if (evidence) next.evidence = String(evidence);

  if (passed) {
    next.status = 'passed';
    next.retries = 0;
    delete next.escalationReason;
    delete next.reopenReason;
    return next;
  }

  next.retries = (Number(next.retries) || 0) + 1;
  const cap = Number(next.maxRetries) || DEFAULT_MAX_RETRIES;
  if (next.retries >= cap) {
    next.status = 'escalated';
    next.escalationReason = `Reached retry limit (${next.retries}/${cap}). Stop auto-retrying and ask human to inspect.`;
  } else {
    next.status = 'rework';
  }
  return next;
}

/**
 * Evaluate checkpoint health against live plan drift and blocked file findings.
 * Automatically reopens previously "passed" checkpoints affected by goal drift or blocked files.
 */
export function evaluateCheckpoints(lockData, currentPlan, drift, findings) {
  const baseCheckpoints =
    Array.isArray(lockData?.checkpoints) && lockData.checkpoints.length > 0
      ? lockData.checkpoints
      : buildBaselineCheckpoints(currentPlan);

  const driftedGoalIds = new Set((drift?.driftedGoals || []).map((d) => d.id));
  const affectedFiles = new Set([
    ...(drift?.directFiles || []),
    ...(drift?.inferredFiles || []),
    ...(findings || []).filter((f) => f.severity === 'blocked').map((f) => f.file),
  ]);

  const evaluated = [];
  const checkpointFindings = [];

  for (const cp of baseCheckpoints) {
    const item = { ...cp };
    const goalDrifted = driftedGoalIds.has(item.goalId);
    const fileImpacted = (item.files || []).some((f) => affectedFiles.has(f));

    if (item.status === 'passed' && (goalDrifted || fileImpacted)) {
      item.status = 'reopened';
      item.reopenReason = goalDrifted
        ? `Goal ${item.goalId} changed after this checkpoint passed.`
        : 'A linked file was modified or flagged after this checkpoint passed.';

      checkpointFindings.push({
        code: 'CHECKPOINT_REOPENED',
        severity: 'warning',
        file: item.files?.[0] || 'roadmap/plan.md',
        goalId: item.goalId,
        checkpointId: item.id,
        title: 'Previously passed checkpoint reopened by change impact',
        detail: `Checkpoint ${item.id} ("${item.title}") must be re-verified: ${item.reopenReason}`,
      });
    } else if (item.status === 'escalated') {
      checkpointFindings.push({
        code: 'CHECKPOINT_ESCALATED',
        severity: 'blocked',
        file: item.files?.[0] || 'roadmap/plan.md',
        goalId: item.goalId,
        checkpointId: item.id,
        title: 'Checkpoint hit retry cap and requires human review',
        detail: `Checkpoint ${item.id} ("${item.title}") failed ${item.retries}/${item.maxRetries} times.`,
      });
    }

    evaluated.push(item);
  }

  return {
    checkpoints: evaluated,
    findings: checkpointFindings,
  };
}
