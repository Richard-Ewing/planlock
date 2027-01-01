import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { approvePlan, parsePlanMarkdown, readLockFile, resolveSafeRepoPath } from '../src/index.mjs';

test('resolveSafeRepoPath blocks absolute paths and directory traversal', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-path-'));
  try {
    const ok = resolveSafeRepoPath(root, 'src/tasks/capture.js');
    assert.strictEqual(ok.relPath, 'src/tasks/capture.js');

    assert.throws(() => resolveSafeRepoPath(root, '../secrets.env'), /escapes repository root/);
    assert.throws(() => resolveSafeRepoPath(root, '../../etc/passwd'), /escapes repository root/);
    assert.throws(() => resolveSafeRepoPath(root, '/etc/passwd'), /Absolute path rejected/);
    assert.throws(() => resolveSafeRepoPath(root, 'C:\\Windows\\System32'), /Absolute path rejected/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parsePlanMarkdown parses goals, files, statuses, and protected lists', () => {
  const md = `# FocusBoard

## What We Are Building
A calm daily organizer for work tasks.

## Goals
- [G1] Capture a task fast
  - Files: src/capture.js, src/store.js
  - Status: completed
- [G2] Protect saved tasks
  - Files: src/guard.js

## Protected Files
- src/guard.js
- test/**/*.test.js
`;
  const parsed = parsePlanMarkdown(md);
  assert.strictEqual(parsed.title, 'FocusBoard');
  assert.strictEqual(parsed.summary, 'A calm daily organizer for work tasks.');
  assert.strictEqual(parsed.goals.length, 2);
  assert.deepStrictEqual(parsed.goals[0].files, ['src/capture.js', 'src/store.js']);
  assert.strictEqual(parsed.goals[0].status, 'completed');
  assert.deepStrictEqual(parsed.protectedFiles, ['src/guard.js', 'test/**/*.test.js']);
  assert.strictEqual(parsed.planHash.length, 64);
});

test('approvePlan creates deterministic SHA-256 plan.lock.json baseline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-lock-'));
  try {
    fs.mkdirSync(path.join(dir, 'roadmap'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });

    fs.writeFileSync(
      path.join(dir, 'roadmap/plan.md'),
      `# Demo App\n\n## Goals\n- [G1] Save data\n  - Files: src/save.js\n\n## Protected Files\n- src/save.js\n`,
      'utf8'
    );
    fs.writeFileSync(path.join(dir, 'src/save.js'), 'export const save = () => true;\n', 'utf8');
    fs.writeFileSync(
      path.join(dir, 'test/save.test.js'),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('saves', () => { assert.strictEqual(1, 1); });\n`,
      'utf8'
    );

    const { lockPath, lock } = approvePlan(dir, { approvedBy: 'tester' });
    assert.strictEqual(lockPath, 'plan.lock.json');
    assert.strictEqual(lock.goals.length, 1);
    assert.ok(lock.protectedFiles['src/save.js']);
    assert.ok(lock.testBaselines['test/save.test.js']);
    assert.strictEqual(lock.testBaselines['test/save.test.js'].inventory.strictCount, 1);

    const loaded = readLockFile(dir);
    assert.strictEqual(loaded.exists, true);
    assert.strictEqual(loaded.lock.planHash, lock.planHash);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
