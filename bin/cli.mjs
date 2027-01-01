#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLoopbackUrl, startBoardServer } from '../src/board.mjs';
import { runCheck } from '../src/check.mjs';
import { createDemoWorkspace, runDemo } from '../src/demo.mjs';
import { discoverRepository } from '../src/discover.mjs';
import { approvePlan, updateCheckpointStatus } from '../src/lock.mjs';
import { DEFAULT_CONFIG, DEFAULT_CONFIG_PATH, DEFAULT_PLAN_MD, DEFAULT_PLAN_PATH, readPlanFromRepo } from '../src/plan.mjs';
import { generateReceipt } from '../src/receipt.mjs';
import { runShipGate } from '../src/ship-guard-bridge.mjs';
import { buildPlanStrategy } from '../src/strategy.mjs';
import { getPreCommitHookStatus, installPreCommitHook, uninstallPreCommitHook } from '../src/hook.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      args.push(a);
    }
  }
  return { command: args[0] || 'help', rest: args.slice(1), flags };
}

function initProject(repoRoot) {
  const rootAbs = path.resolve(repoRoot);
  const planAbs = path.join(rootAbs, DEFAULT_PLAN_PATH);
  const cfgAbs = path.join(rootAbs, DEFAULT_CONFIG_PATH);
  const created = [];

  if (!fs.existsSync(planAbs)) {
    fs.mkdirSync(path.dirname(planAbs), { recursive: true });
    fs.writeFileSync(planAbs, DEFAULT_PLAN_MD, 'utf8');
    created.push(DEFAULT_PLAN_PATH);
  }
  if (!fs.existsSync(cfgAbs)) {
    fs.writeFileSync(cfgAbs, JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n', 'utf8');
    created.push(DEFAULT_CONFIG_PATH);
  }

  // Copy drop-in agent skills into .planlock/skills/
  const srcSkillsDir = path.join(__dirname, '..', 'skills');
  const destSkillsDir = path.join(rootAbs, '.planlock', 'skills');
  if (fs.existsSync(srcSkillsDir)) {
    fs.mkdirSync(destSkillsDir, { recursive: true });
    for (const file of fs.readdirSync(srcSkillsDir)) {
      const target = path.join(destSkillsDir, file);
      if (!fs.existsSync(target)) {
        fs.copyFileSync(path.join(srcSkillsDir, file), target);
        created.push(`.planlock/skills/${file}`);
      }
    }
  }

  return created;
}

function printHelp() {
  console.log(`
Planlock v${pkg.version} -- Build products with AI. Without the chaos.

Usage:
  planlock demo                                   Run 10-second local demo (0 API keys)
  planlock discover [--dir <path>] [--json]       Inspect existing repo stack, tests, and protected risks
  planlock init [--dir <path>]                    Create roadmap/plan.md, config, and agent skills
  planlock plan [--dir <path>] [--json]           Auto-select engineering types & checkpoints per goal/task
  planlock approve [--dir <path>]                 Approve and lock goals, checkpoints, files, and tests (alias: lock)
  planlock check [--dir <path>] [--json]          Catch weakened tests, protected edits, drift, and reopened checkpoints
    [--strict-drift]                              Exit 1 on plan drift warnings as well as blocked checks
    [--allow-test-edit --reason "<why>"]          Record an explicit human override for intentional test changes
  planlock checkpoint <pass|fail> <ID> [--evidence "<note>"]
                                                  Record a checkpoint result (enforces maxRetries escalation)
  planlock ship [--dir <path>] [--json]           Run Planlock + optional agent-ship-guard -> unified PR receipt
    [--skip-ship-guard] [--ship-guard-bin <path>] [--format md|json] [--out <f>]
  planlock receipt [--format md|json] [--out <f>] Generate a verifiable PR launch receipt
  planlock hook <install|uninstall|status> [--dir <path>] [--strict-drift]
                                                  Manage the Git pre-commit guard hook
  planlock board [--dir <path>] [--port 4173]     Open optional local visual board (auto-opens browser)
    [--demo] [--clean] [--no-open]                Launch pre-loaded FocusBoard demo or disable auto-open
  planlock version                                Print installed version
`);
}

async function main() {
  const { command, rest, flags } = parseArgs(process.argv.slice(2));
  const repoRoot = flags.dir ? path.resolve(String(flags.dir)) : process.cwd();

  if (flags.version || command === 'version' || command === '--version' || command === '-v') {
    console.log(pkg.version);
    process.exit(0);
  }

  if (flags.help || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    process.exit(0);
  }

  if (command === 'demo') {
    const demoRes = runDemo({ silent: Boolean(flags.json) });
    if (flags.json) {
      console.log(JSON.stringify(demoRes, null, 2));
    }
    process.exit(0);
  }

  if (command === 'init') {
    const created = initProject(repoRoot);
    if (flags.json) {
      console.log(JSON.stringify({ initialized: true, created }, null, 2));
    } else if (created.length === 0) {
      console.log('Planlock is already initialized in this repository.');
    } else {
      console.log('Planlock initialized. Created:');
      for (const f of created) console.log(`  - ${f}`);
      console.log('');
      console.log('Next step: edit roadmap/plan.md in plain English, then run "planlock approve".');
    }
    process.exit(0);
  }

  if (command === 'discover') {
    const report = discoverRepository(repoRoot);
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Planlock Discovery -- ${report.repoName}`);
      console.log(`  Stack:              ${report.stack.length ? report.stack.join(', ') : 'None detected yet'}`);
      console.log(`  Files scanned:      ${report.totalFiles} (${report.sourceFileCount} source, ${report.testFileCount} tests)`);
      console.log(`  Suggested protect:  ${report.suggestedProtectedFiles.length ? report.suggestedProtectedFiles.join(', ') : 'None'}`);
      if (report.unknowns.length > 0) {
        console.log('  Needs attention:');
        for (const u of report.unknowns) console.log(`    - ${u}`);
      }
    }
    process.exit(0);
  }

  if (command === 'plan') {
    const planRes = readPlanFromRepo(repoRoot);
    if (!planRes.exists || !planRes.plan) {
      throw new Error(`No plan found at ${planRes.planPath}. Run "planlock init" first.`);
    }
    const strategy = buildPlanStrategy(planRes.plan);
    if (flags.json) {
      console.log(JSON.stringify(strategy, null, 2));
    } else {
      console.log(`Planlock Engineering Strategy -- ${strategy.planTitle}`);
      for (const g of strategy.goals) {
        console.log(`\n  [${g.id}] ${g.title}`);
        console.log(`    Engineering types: ${g.strategy.labels.join(', ')}`);
        console.log(`    Disciplines:       ${g.strategy.disciplines.join(', ')}`);
        if (g.tasks.length > 0) {
          console.log('    Tasks:');
          for (const t of g.tasks) {
            console.log(`      - [${t.id}] ${t.title} -> ${t.strategy.labels.join(', ')}`);
          }
        }
      }
    }
    process.exit(0);
  }

  if (command === 'checkpoint') {
    const action = rest[0];
    const cpId = rest[1];
    if ((action !== 'pass' && action !== 'fail') || !cpId) {
      throw new Error('Usage: planlock checkpoint <pass|fail> <CHECKPOINT_ID> [--evidence "<note>"]');
    }
    const updated = updateCheckpointStatus(
      repoRoot,
      cpId,
      action === 'pass',
      flags.evidence ? String(flags.evidence) : ''
    );
    if (flags.json) {
      console.log(JSON.stringify(updated, null, 2));
    } else {
      console.log(`Checkpoint ${updated.id}: ${updated.status} (retries ${updated.retries}/${updated.maxRetries})`);
      if (updated.escalationReason) console.log(`  ${updated.escalationReason}`);
    }
    process.exit(updated.status === 'escalated' ? 1 : 0);
  }

  if (command === 'ship') {
    const format = flags.format === 'json' ? 'json' : 'md';
    const shipRes = runShipGate(repoRoot, {
      strictDrift: Boolean(flags['strict-drift']),
      allowTestEdit: Boolean(flags['allow-test-edit']),
      reason: flags.reason ? String(flags.reason) : '',
      skipShipGuard: Boolean(flags['skip-ship-guard']),
      shipGuardBin: flags['ship-guard-bin'] ? String(flags['ship-guard-bin']) : undefined,
      format,
      outPath: flags.out ? String(flags.out) : undefined,
      recordActivity: Boolean(flags['record-activity']),
    });
    if (flags.json || (!flags.out && format === 'json')) {
      console.log(JSON.stringify(shipRes.receipt, null, 2));
    } else if (flags.out) {
      console.log(`Ship gate: ${shipRes.overallStatus} (receipt written to ${flags.out})`);
    } else {
      process.stdout.write(shipRes.markdown);
    }
    process.exit(shipRes.combinedBlocked > 0 ? 1 : 0);
  }

  if (command === 'approve' || command === 'lock') {
    const res = approvePlan(repoRoot);
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Plan approved and locked in ${res.lockPath}`);
      console.log(`  Plan SHA-256:    ${res.lock.planHash.slice(0, 16)}`);
      console.log(`  Goals locked:    ${res.lock.goals.length}`);
      console.log(`  Protected files: ${Object.keys(res.lock.protectedFiles).length}`);
      console.log(`  Tests sealed:    ${Object.keys(res.lock.testBaselines).length}`);
    }
    process.exit(0);
  }

  if (command === 'check') {
    const result = runCheck(repoRoot, {
      strictDrift: Boolean(flags['strict-drift']),
      allowTestEdit: Boolean(flags['allow-test-edit']),
      reason: flags.reason ? String(flags.reason) : '',
      recordActivity: Boolean(flags['record-activity']),
    });

    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`Planlock Check: ${result.status} (${result.passedChecks}/${result.totalChecks} checks passed in ${result.durationMs} ms)`);
      if (result.findings.length === 0) {
        console.log('  All approved goals, protected files, and test baselines are intact.');
      } else {
        for (const f of result.findings) {
          const tag = f.severity === 'blocked' ? 'BLOCKED' : 'CHECK NEEDED';
          console.log(`  [${tag}] ${f.title} (${f.file})`);
          console.log(`    ${f.detail}`);
          if (f.directFiles && f.directFiles.length > 0) {
            console.log(`    Direct files:    ${f.directFiles.join(', ')}`);
          }
          if (f.inferredFiles && f.inferredFiles.length > 0) {
            console.log(`    Connected files: ${f.inferredFiles.join(', ')}`);
          }
        }
      }
    }
    process.exit(result.blockedCount > 0 ? 1 : 0);
  }

  if (command === 'receipt') {
    const format = flags.format === 'json' ? 'json' : 'md';
    const { receipt, markdown } = generateReceipt(repoRoot, {
      format,
      outPath: flags.out ? String(flags.out) : undefined,
      allowTestEdit: Boolean(flags['allow-test-edit']),
      reason: flags.reason ? String(flags.reason) : '',
      recordActivity: Boolean(flags['record-activity']),
    });

    if (flags.out) {
      console.log(`Receipt written to ${flags.out} (SHA-256: ${receipt.receiptHash.slice(0, 16)})`);
    } else if (format === 'json') {
      console.log(JSON.stringify(receipt, null, 2));
    } else {
      process.stdout.write(markdown);
    }
    process.exit(receipt.blockedCount > 0 ? 1 : 0);
  }

  if (command === 'hook') {
    const action = rest[0] || 'status';
    if (action === 'install') {
      const res = installPreCommitHook(repoRoot, { strictDrift: Boolean(flags['strict-drift']) });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`Installed Planlock pre-commit hook at ${res.hookPath}`);
      }
      process.exit(0);
    }
    if (action === 'uninstall') {
      const res = uninstallPreCommitHook(repoRoot);
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(
          res.removed
            ? `Removed Planlock pre-commit hook from ${res.hookPath}`
            : 'No Planlock pre-commit hook found to remove.'
        );
      }
      process.exit(0);
    }
    if (action === 'status') {
      const status = getPreCommitHookStatus(repoRoot);
      if (flags.json) {
        console.log(JSON.stringify(status, null, 2));
      } else if (!status.hasGit) {
        console.log('No .git directory found.');
      } else {
        console.log(
          status.installed
            ? `Installed: ${status.hookPath}`
            : `Not installed (${status.hookPath})`
        );
      }
      process.exit(0);
    }
    throw new Error(`Unknown hook subcommand: ${action}. Expected install, uninstall, or status.`);
  }

  if (command === 'board') {
    if (flags.port === true) {
      throw new Error('--port requires a numeric value between 0 and 65535');
    }
    const explicitPort = flags.port !== undefined;
    const requestedPort = explicitPort ? Number(flags.port) : 4173;
    if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
      throw new Error(`Invalid port: ${flags.port}`);
    }

    let targetDir = repoRoot;
    let tempParent = null;

    const cleanupTemp = () => {
      if (tempParent && fs.existsSync(tempParent)) {
        try {
          fs.rmSync(tempParent, { recursive: true, force: true });
        } catch {}
      }
    };

    let handle;
    try {
      if (flags.demo) {
        tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-board-demo-'));
        targetDir = path.join(tempParent, 'focusboard');
        fs.mkdirSync(targetDir, { recursive: true });
        createDemoWorkspace(targetDir, { withIssues: !flags.clean });
      }

      try {
        handle = await startBoardServer(targetDir, { port: requestedPort });
      } catch (err) {
        if (!explicitPort && err && err.code === 'EADDRINUSE') {
          handle = await startBoardServer(targetDir, { port: 0 });
        } else {
          throw err;
        }
      }
    } catch (err) {
      cleanupTemp();
      throw err;
    }

    const modeLabel = flags.demo ? ' (FocusBoard live demo)' : '';
    console.log(`Planlock Local Board running at ${handle.url}${modeLabel}`);
    console.log('Loopback only (127.0.0.1). Leave this window open while viewing; press Ctrl+C to stop.');

    if (!flags['no-open']) {
      openLoopbackUrl(handle.url);
    }

    let cleaned = false;
    const shutdown = async () => {
      if (cleaned) return;
      cleaned = true;
      try {
        await handle.close();
      } catch {
        // Ignore close errors during shutdown
      } finally {
        cleanupTemp();
        process.exit(0);
      }
    };
    process.on('exit', cleanupTemp);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('SIGHUP', shutdown);
    process.on('SIGBREAK', shutdown);
    return;
  }

  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  console.error(`Planlock error: ${err.message}`);
  process.exit(1);
});
