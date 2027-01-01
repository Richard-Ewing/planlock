import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDemoWorkspace, generateReceipt, runCheck } from '../src/index.mjs';

test('runCheck catches weakened test, protected file edit, and Goal 2 drift simultaneously', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-check-'));
  try {
    createDemoWorkspace(dir, { withIssues: true });
    const res = runCheck(dir);

    assert.strictEqual(res.status, 'BLOCKED');
    assert.ok(res.blockedCount >= 2);
    assert.ok(res.warningCount >= 1);
    assert.ok(res.findings.some((f) => f.code === 'PROTECTED_FILE_MODIFIED'));
    assert.ok(res.findings.some((f) => f.code === 'TEST_SKIP_ADDED'));
    assert.ok(res.findings.some((f) => f.code === 'TEST_MATCHER_WEAKENED'));
    assert.ok(res.findings.some((f) => f.code === 'PLAN_DRIFT_DETECTED'));
    assert.ok(res.findings.some((f) => f.code === 'CHECKPOINT_REOPENED'));
    assert.deepStrictEqual(res.drift.directFiles, ['src/tasks/priorities.js']);
    assert.deepStrictEqual(res.drift.inferredFiles, ['src/ui/today-view.js']);

    // --allow-test-edit requires --reason
    assert.throws(() => runCheck(dir, { allowTestEdit: true }), /requires --reason/);

    // Explicit reason overrides test findings while keeping protected file block active
    const overridden = runCheck(dir, {
      allowTestEdit: true,
      reason: 'Intentional test refactor approved by founder',
    });
    assert.strictEqual(overridden.override.allowTestEdit, true);
    assert.ok(overridden.override.overriddenCount >= 2);
    assert.ok(overridden.findings.some((f) => f.code === 'PROTECTED_FILE_MODIFIED'));
    assert.ok(!overridden.findings.some((f) => f.code === 'TEST_SKIP_ADDED'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generateReceipt creates deterministic SHA-256 Markdown and JSON receipts for clean repo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-receipt-'));
  try {
    createDemoWorkspace(dir, { withIssues: false });
    const { receipt, markdown } = generateReceipt(dir, {
      format: 'md',
      outPath: 'roadmap/receipt.md',
    });

    assert.strictEqual(receipt.status, 'PASS');
    assert.strictEqual(receipt.passedChecks, 4);
    assert.strictEqual(receipt.receiptHash.length, 64);
    assert.ok(markdown.includes('Ready to Ship (All checks passed)'));
    assert.ok(fs.existsSync(path.join(dir, 'roadmap/receipt.md')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
