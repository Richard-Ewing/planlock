import fs from 'node:fs';
import path from 'node:path';
import { runCheck } from './check.mjs';
import { appendLockActivity } from './lock.mjs';
import { resolveSafeRepoPath, sha256Text } from './utils.mjs';

/**
 * Generate a verifiable launch receipt (Markdown for Pull Requests or JSON for CI).
 */
export function generateReceipt(repoRoot, options = {}) {
  const result = options.checkResult || runCheck(repoRoot, options);
  const generatedAt = new Date().toISOString();

  const payload = {
    schemaVersion: 1,
    generatedAt,
    status: result.status,
    planTitle: result.planTitle,
    planHash: result.planHash,
    lockedPlanHash: result.lockedPlanHash,
    approvedAt: result.approvedAt,
    passedChecks: result.passedChecks,
    totalChecks: result.totalChecks,
    blockedCount: result.blockedCount,
    warningCount: result.warningCount,
    protectedCount: result.protectedCount,
    testCount: result.testCount,
    durationMs: result.durationMs,
    checks: result.checks,
    findings: result.findings,
    drift: result.drift,
    override: result.override,
  };

  const receiptHash = sha256Text(JSON.stringify(payload));
  const receipt = { ...payload, receiptHash };

  const statusHeadline =
    result.status === 'PASS'
      ? 'Ready to Ship (All checks passed)'
      : result.status === 'WARN'
        ? `Review Recommended (${result.warningCount} warning)`
        : `Hold Launch (${result.blockedCount} blocked check(s))`;

  const lines = [
    `# Planlock Launch Receipt`,
    ``,
    `**Status:** ${statusHeadline}`,
    `**Product:** ${result.planTitle}`,
    `**Verified:** ${generatedAt} (${result.durationMs} ms, 0 LLM calls)`,
    `**Receipt SHA-256:** \`${receiptHash.slice(0, 16)}\``,
    ``,
    `## Verification Summary`,
    ``,
    `| Check | Result |`,
    `| :--- | :--- |`,
    ...result.checks.map((c) => `| ${c.label} | ${c.passed ? 'Passed' : 'Attention needed'} |`),
    `| Protected files monitored | ${result.protectedCount} |`,
    `| JS/TS test files monitored | ${result.testCount} |`,
  ];

  if (result.override) {
    lines.push(
      ``,
      `## Explicit Human Override`,
      `- Test edit override enabled (${result.override.overriddenCount} finding(s) acknowledged)`,
      `- Reason: ${result.override.reason}`
    );
  }

  if (result.findings.length > 0) {
    lines.push(``, `## Findings`, ``);
    for (const f of result.findings) {
      const tag = f.severity === 'blocked' ? 'BLOCKED' : 'CHECK NEEDED';
      lines.push(`- **[${tag}] ${f.title}** (\`${f.file}\`): ${f.detail}`);
      if (f.directFiles && f.directFiles.length > 0) {
        lines.push(`  - Direct plan files: ${f.directFiles.map((x) => `\`${x}\``).join(', ')}`);
      }
      if (f.inferredFiles && f.inferredFiles.length > 0) {
        lines.push(`  - Connected importing files (inferred): ${f.inferredFiles.map((x) => `\`${x}\``).join(', ')}`);
      }
    }
  } else {
    lines.push(``, `All approved goals, protected files, and test baselines are intact.`);
  }

  const markdown = lines.join('\n') + '\n';

  if (options.outPath) {
    const { absPath } = resolveSafeRepoPath(repoRoot, options.outPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    const content = options.format === 'json' ? JSON.stringify(receipt, null, 2) + '\n' : markdown;
    fs.writeFileSync(absPath, content, 'utf8');
  }

  if (options.recordActivity) {
    appendLockActivity(repoRoot, {
      kind: 'ok',
      label: 'Launch receipt generated',
      detail: `SHA-256 ${receiptHash.slice(0, 12)} (${result.status})`,
    });
  }

  return { receipt, markdown };
}
