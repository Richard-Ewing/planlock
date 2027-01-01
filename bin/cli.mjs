#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBoardServer } from '../src/board.mjs';
import { runCheck } from '../src/check.mjs';
import { runDemo } from '../src/demo.mjs';
import { approvePlan } from '../src/lock.mjs';
import { DEFAULT_CONFIG, DEFAULT_CONFIG_PATH, DEFAULT_PLAN_MD, DEFAULT_PLAN_PATH } from '../src/plan.mjs';
import { generateReceipt } from '../src/receipt.mjs';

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
  planlock init [--dir <path>]                    Create roadmap/plan.md, config, and agent skills
  planlock approve [--dir <path>]                 Approve and lock goals, protected files, and tests (alias: lock)
  planlock check [--dir <path>] [--json]          Catch weakened tests, protected edits, and plan drift
    [--strict-drift]                              Exit 1 on plan drift warnings as well as blocked checks
    [--allow-test-edit --reason "<why>"]          Record an explicit human override for intentional test changes
  planlock receipt [--format md|json] [--out <f>] Generate a verifiable PR launch receipt
  planlock board [--dir <path>] [--port 4173]     Open optional local visual board (127.0.0.1 only)
  planlock version                                Print installed version
`);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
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

  if (command === 'board') {
    const port = flags.port ? Number(flags.port) : 4173;
    const handle = await startBoardServer(repoRoot, { port });
    console.log(`Planlock Local Board running at ${handle.url} (loopback only, press Ctrl+C to stop)`);
    process.on('SIGINT', async () => {
      await handle.close();
      process.exit(0);
    });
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
