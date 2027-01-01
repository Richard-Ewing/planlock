import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runCheck } from './check.mjs';
import { generateReceipt } from './receipt.mjs';
import { resolveSafeRepoPath, sha256Text } from './utils.mjs';

/**
 * Resolve a locally installed agent-ship-guard CLI binary if available (zero forced network fetch).
 * Checks: explicit override -> local node_modules -> sibling workspace.
 */
export function resolveShipGuardInvocation(repoRoot, explicitBin = null) {
  if (explicitBin) {
    const abs = path.resolve(explicitBin);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      throw new Error(`Specified --ship-guard-bin must be an existing file: ${abs}`);
    }
    return { command: process.execPath, args: [abs], mode: 'explicit' };
  }

  const localScript = path.join(path.resolve(repoRoot), 'node_modules', 'agent-ship-guard', 'bin', 'cli.mjs');
  if (fs.existsSync(localScript) && fs.statSync(localScript).isFile()) {
    return { command: process.execPath, args: [localScript], mode: 'local-node-modules' };
  }

  const siblingScript = path.resolve(repoRoot, '..', 'agent-ship-guard', 'bin', 'cli.mjs');
  if (fs.existsSync(siblingScript) && fs.statSync(siblingScript).isFile()) {
    return { command: process.execPath, args: [siblingScript], mode: 'sibling' };
  }

  return null;
}

/**
 * Run agent-ship-guard --json against repoRoot using a resolved local binary.
 * Fails closed on spawn errors, timeouts, or malformed/non-object JSON output.
 */
export function runShipGuardScan(repoRoot, options = {}) {
  const target = resolveShipGuardInvocation(repoRoot, options.shipGuardBin || null);
  if (!target) {
    return {
      executed: false,
      available: false,
      status: 'SKIPPED',
      reason:
        'agent-ship-guard not installed locally. Install it or run: npx --yes agent-ship-guard . --json',
      blockers: 0,
      warnings: 0,
      findings: [],
    };
  }

  const proc = spawnSync(target.command, [...target.args, path.resolve(repoRoot), '--json'], {
    encoding: 'utf8',
    timeout: 30_000,
  });

  if (proc.error) {
    return {
      executed: true,
      available: true,
      mode: target.mode,
      status: 'ERROR',
      reason: proc.error.message,
      blockers: 1,
      warnings: 0,
      findings: [],
    };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(String(proc.stdout || '').trim());
  } catch {
    return {
      executed: true,
      available: true,
      mode: target.mode,
      status: 'ERROR',
      reason: `Could not parse agent-ship-guard JSON output (exit ${proc.status})`,
      blockers: 1,
      warnings: 0,
      findings: [],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      executed: true,
      available: true,
      mode: target.mode,
      status: 'ERROR',
      reason: 'agent-ship-guard returned invalid non-object JSON payload',
      blockers: 1,
      warnings: 0,
      findings: [],
    };
  }

  const rawBlockers = Array.isArray(parsed.blockers)
    ? parsed.blockers.length
    : parsed.blockers === undefined
      ? 0
      : Number(parsed.blockers);
  const rawWarnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.length
    : parsed.warnings === undefined
      ? 0
      : Number(parsed.warnings);
  if (!Number.isFinite(rawBlockers) || rawBlockers < 0 || !Number.isFinite(rawWarnings) || rawWarnings < 0) {
    return {
      executed: true,
      available: true,
      mode: target.mode,
      status: 'ERROR',
      reason: 'agent-ship-guard returned non-numeric blocker or warning count',
      blockers: 1,
      warnings: 0,
      findings: [],
    };
  }

  const parsedFindings = Array.isArray(parsed.findings)
    ? parsed.findings
    : [
        ...(Array.isArray(parsed.blockers) ? parsed.blockers : []),
        ...(Array.isArray(parsed.warnings) ? parsed.warnings : []),
      ];

  return {
    executed: true,
    available: true,
    mode: target.mode,
    status: rawBlockers > 0 ? 'BLOCKED' : rawWarnings > 0 ? 'WARN' : 'PASS',
    scannedFiles: Number.isFinite(Number(parsed.scannedFiles)) ? Number(parsed.scannedFiles) : 0,
    durationMs: Number.isFinite(Number(parsed.durationMs)) ? Number(parsed.durationMs) : 0,
    blockers: rawBlockers,
    warnings: rawWarnings,
    findings: parsedFindings,
  };
}

/**
 * Combined pre-ship gate:
 *   Stage 1: Planlock deterministic check (plan lock, protected files, test guard, drift, checkpoints)
 *   Stage 2: Optional agent-ship-guard scan (secrets, silent fake fallbacks, AI slop)
 * Produces 1 unified Launch Receipt (Markdown + JSON) with a recalculated SHA-256 fingerprint.
 */
export function runShipGate(repoRoot, options = {}) {
  const checkResult = runCheck(repoRoot, {
    strictDrift: Boolean(options.strictDrift),
    allowTestEdit: Boolean(options.allowTestEdit),
    reason: options.reason || '',
    recordActivity: Boolean(options.recordActivity),
  });

  const shipGuard = options.skipShipGuard
    ? { executed: false, available: false, status: 'SKIPPED', blockers: 0, warnings: 0, findings: [] }
    : runShipGuardScan(repoRoot, { shipGuardBin: options.shipGuardBin });

  const shipBlockers = shipGuard.executed || shipGuard.status === 'ERROR' ? shipGuard.blockers : 0;
  const shipWarnings = shipGuard.executed ? shipGuard.warnings : 0;
  const combinedBlocked = checkResult.blockedCount + shipBlockers;
  const combinedWarnings = checkResult.warningCount + shipWarnings;
  const overallStatus = combinedBlocked > 0 ? 'BLOCKED' : combinedWarnings > 0 ? 'WARN' : 'PASS';

  const { receipt, markdown } = generateReceipt(repoRoot, {
    checkResult,
    recordActivity: Boolean(options.recordActivity),
  });

  const combinedPayload = {
    ...receipt,
    receiptHash: undefined,
    status: overallStatus,
    overallStatus,
    combinedBlocked,
    combinedWarnings,
    shipGuard,
  };
  const combinedHash = sha256Text(JSON.stringify(combinedPayload));
  const combinedReceipt = {
    ...combinedPayload,
    receiptHash: combinedHash,
  };

  const overallHeadline =
    overallStatus === 'PASS'
      ? 'Ready to Ship (All checks passed)'
      : overallStatus === 'WARN'
        ? `Review Recommended (${combinedWarnings} warning(s))`
        : `Hold Launch (${combinedBlocked} blocked check(s))`;

  const updatedBaseMarkdown = markdown
    .replace(/^\*\*Status:\*\* .+$/m, `**Status:** ${overallHeadline}`)
    .replace(/^\*\*Receipt SHA-256:\*\* `.+`$/m, `**Receipt SHA-256:** \`${combinedHash.slice(0, 16)}\``);

  const shipSection = shipGuard.executed
    ? [
        '',
        '## Delivery Safety Scan (`agent-ship-guard`)',
        '',
        `- **Status:** ${shipGuard.status}${shipGuard.reason ? ` (${shipGuard.reason})` : ` (${shipGuard.scannedFiles} files scanned in ${shipGuard.durationMs} ms)`}`,
        `- **Blockers:** ${shipGuard.blockers} | **Warnings:** ${shipGuard.warnings}`,
      ].join('\n')
    : [
        '',
        '## Delivery Safety Scan (`agent-ship-guard`)',
        '',
        `- **Status:** Not run locally (${shipGuard.reason || 'skipped'})`,
        '- Run standalone: `npx --yes agent-ship-guard .`',
      ].join('\n');

  const combinedMarkdown = updatedBaseMarkdown.trimEnd() + '\n' + shipSection + '\n';

  if (options.outPath) {
    const { absPath: outAbs } = resolveSafeRepoPath(repoRoot, options.outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(
      outAbs,
      options.format === 'json' ? JSON.stringify(combinedReceipt, null, 2) + '\n' : combinedMarkdown,
      'utf8'
    );
  }

  return {
    overallStatus,
    combinedBlocked,
    combinedWarnings,
    checkResult,
    shipGuard,
    receipt: combinedReceipt,
    markdown: combinedMarkdown,
  };
}
