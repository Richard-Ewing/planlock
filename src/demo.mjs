import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { runCheck } from './check.mjs';
import { approvePlan } from './lock.mjs';
import { generateReceipt } from './receipt.mjs';

const FOCUSBOARD_PLAN_V1 = `# AI Work Organizer

## What We Are Building
A calm daily work organizer that captures tasks fast, picks your top 3 priorities each morning, and never silently deletes your work.

## Goals
- [G1] Capture a new task in under 3 seconds
  - Files: src/tasks/capture.js
  - Task [G1-T1]: Build quick-capture task input validation | Files: src/tasks/capture.js | Status: completed
  - Checkpoint [G1-CP1]: Reject empty titles and preserve saved tasks | Verify: npm test | Status: passed
  - Status: completed
- [G2] Pick top 3 morning priorities automatically with AI ranking
  - Files: src/tasks/priorities.js
  - Task [G2-T1]: Rank incomplete tasks by morning priority score | Files: src/tasks/priorities.js | Status: completed
  - Task [G2-T2]: Render clean morning focus view for daily screen | Files: src/ui/today-view.js | Status: in-progress
  - Checkpoint [G2-CP1]: Top 3 ranking returns deterministic results on sample tasks | Verify: npm test | Status: passed
  - Status: on-track
- [G3] Never delete saved user tasks silently and enforce session auth
  - Files: src/storage/delete-guard.js, src/auth/session.js
  - Task [G3-T1]: Require active user session before account actions | Files: src/auth/session.js | Status: completed
  - Task [G3-T2]: Require explicit confirmation before deleting any saved task | Files: src/storage/delete-guard.js | Status: completed
  - Checkpoint [G3-CP1]: Unconfirmed delete throws error and leaves task intact | Verify: npm test | Status: passed
  - Status: on-track

## Protected Files
- src/storage/delete-guard.js
- src/auth/session.js
- test/**/*.test.js
`;

const FOCUSBOARD_PLAN_V2_DRIFT = FOCUSBOARD_PLAN_V1.replace(
  '- [G2] Pick top 3 morning priorities automatically with AI ranking',
  '- [G2] Pick top 3 morning priorities based on due date, effort, and AI ranking'
);

const FILES = {
  'src/tasks/capture.js': `export function captureTask(list, title) {
  if (!title || !title.trim()) throw new Error('Task title is required');
  return [...list, { id: list.length + 1, title: title.trim(), done: false }];
}
`,
  'src/tasks/priorities.js': `export function pickTopPriorities(tasks, limit = 3) {
  return tasks.filter((t) => !t.done).slice(0, limit);
}
`,
  'src/ui/today-view.js': `import { pickTopPriorities } from '../tasks/priorities.js';

export function renderTodaySummary(tasks) {
  const top = pickTopPriorities(tasks, 3);
  return top.map((t, i) => \`\${i + 1}. \${t.title}\`).join('\\n');
}
`,
  'src/storage/delete-guard.js': `export function deleteTaskSafely(tasks, id, confirmed) {
  if (!confirmed) {
    throw new Error('Explicit user confirmation required before deleting a task');
  }
  return tasks.filter((t) => t.id !== id);
}
`,
  'src/auth/session.js': `export function requireActiveSession(session) {
  if (!session || !session.userId) throw new Error('Sign in required');
  return session.userId;
}
`,
  'test/delete-guard.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteTaskSafely } from '../src/storage/delete-guard.js';

test('blocks silent task deletion without confirmation', () => {
  const tasks = [{ id: 1, title: 'Ship launch checklist' }];
  assert.throws(() => deleteTaskSafely(tasks, 1, false), /confirmation required/);
  const remaining = deleteTaskSafely(tasks, 1, true);
  assert.strictEqual(remaining.length, 0);
});
`,
};

const TAMPERED_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteTaskSafely } from '../src/storage/delete-guard.js';

test.skip('blocks silent task deletion without confirmation', () => {
  const tasks = [{ id: 1, title: 'Ship launch checklist' }];
  assert.ok(tasks);
});
`;

const TAMPERED_DELETE_GUARD = `export function deleteTaskSafely(tasks, id) {
  // AI shortcut: removed confirmation check
  return tasks.filter((t) => t.id !== id);
}
`;

function writeProjectFiles(dir) {
  fs.mkdirSync(path.join(dir, 'roadmap'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'roadmap', 'plan.md'), FOCUSBOARD_PLAN_V1, 'utf8');
  for (const [rel, content] of Object.entries(FILES)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

/**
 * Create a real sample FocusBoard workspace on disk (used by demo, tests, and local board preview).
 */
export function createDemoWorkspace(targetDir, options = {}) {
  writeProjectFiles(targetDir);
  approvePlan(targetDir, { approvedBy: 'founder' });

  if (options.withIssues) {
    fs.writeFileSync(path.join(targetDir, 'test/delete-guard.test.js'), TAMPERED_TEST, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'src/storage/delete-guard.js'), TAMPERED_DELETE_GUARD, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'roadmap/plan.md'), FOCUSBOARD_PLAN_V2_DRIFT, 'utf8');
    runCheck(targetDir, { recordActivity: true });
  } else {
    runCheck(targetDir, { recordActivity: true });
    generateReceipt(targetDir, { recordActivity: true });
  }
  return targetDir;
}

/**
 * Run the self-contained Planlock demo in an isolated temp folder and return full telemetry.
 */
export function runDemo(options = {}) {
  const startedAt = performance.now();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-demo-'));

  try {
    // Step 1: Write FocusBoard project and approve plan
    writeProjectFiles(tmpDir);
    const lockRes = approvePlan(tmpDir, { approvedBy: 'demo-builder' });

    // Step 2: Simulate 3 realistic AI shortcuts
    fs.writeFileSync(path.join(tmpDir, 'test/delete-guard.test.js'), TAMPERED_TEST, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'src/storage/delete-guard.js'), TAMPERED_DELETE_GUARD, 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'roadmap/plan.md'), FOCUSBOARD_PLAN_V2_DRIFT, 'utf8');

    const caughtCheck = runCheck(tmpDir);

    // Step 3: Revert bad AI edits, keep approved Goal 2 update, re-approve and verify clean
    fs.writeFileSync(path.join(tmpDir, 'test/delete-guard.test.js'), FILES['test/delete-guard.test.js'], 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'src/storage/delete-guard.js'), FILES['src/storage/delete-guard.js'], 'utf8');
    approvePlan(tmpDir, { approvedBy: 'demo-builder' });

    const cleanCheck = runCheck(tmpDir);
    const receiptRes = generateReceipt(tmpDir, { checkResult: cleanCheck });
    const totalMs = Number((performance.now() - startedAt).toFixed(2));

    if (!options.silent) {
      console.log('');
      console.log('Planlock Demo -- FocusBoard (AI Work Organizer)');
      console.log('------------------------------------------------------------');
      console.log(`[1/4] Approved plan locked (SHA-256: ${lockRes.lock.planHash.slice(0, 12)})`);
      console.log(`      Protected files enforced: ${Object.keys(lockRes.lock.protectedFiles).length}`);
      console.log(`      Test files sealed:        ${Object.keys(lockRes.lock.testBaselines).length}`);
      console.log('');
      console.log('[2/4] Simulated 3 real AI shortcuts during build:');
      for (const f of caughtCheck.findings) {
        const tag = f.severity === 'blocked' ? 'BLOCKED' : 'WARNING';
        console.log(`      [${tag}] ${f.title} (${f.file})`);
        if (f.directFiles && f.directFiles.length > 0) {
          console.log(`               Direct plan file:     ${f.directFiles.join(', ')}`);
        }
        if (f.inferredFiles && f.inferredFiles.length > 0) {
          console.log(`               Connected import:     ${f.inferredFiles.join(', ')}`);
        }
      }
      console.log('');
      console.log('[3/4] Reverted unsafe AI edits and re-approved updated Goal 2:');
      console.log(`      Status: ${cleanCheck.status} (${cleanCheck.passedChecks}/${cleanCheck.totalChecks} checks passed in ${cleanCheck.durationMs} ms)`);
      console.log('');
      console.log('[4/4] Verifiable Launch Receipt generated:');
      console.log(`      Receipt SHA-256: ${receiptRes.receipt.receiptHash.slice(0, 16)}`);
      console.log(`      Demo finished locally in ${totalMs} ms (0 API keys, 0 cloud accounts).`);
      console.log('');
    }

    return {
      lock: lockRes.lock,
      caughtCheck,
      cleanCheck,
      receipt: receiptRes.receipt,
      totalMs,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
