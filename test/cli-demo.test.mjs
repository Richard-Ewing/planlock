import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '..', 'bin', 'cli.mjs');

function runCli(args, cwd) {
  return execFileSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

test('CLI runs demo cleanly with zero API keys', () => {
  const out = runCli(['demo'], process.cwd());
  assert.ok(out.includes('Planlock Demo -- FocusBoard'));
  assert.ok(out.includes('BLOCKED'));
  assert.ok(out.includes('Status: PASS (4/4 checks passed'));
  assert.ok(out.includes('Receipt SHA-256:'));
});

test('CLI init -> approve -> check --json -> receipt works end-to-end', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-cli-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/index.js'), 'export const ok = true;\n', 'utf8');

    const initOut = runCli(['init', '--dir', dir], dir);
    assert.ok(initOut.includes('roadmap/plan.md'));
    assert.ok(fs.existsSync(path.join(dir, '.planlock/skills/roadmap.md')));
    assert.ok(fs.existsSync(path.join(dir, '.planlock/skills/ship.md')));

    const approveOut = runCli(['approve', '--dir', dir], dir);
    assert.ok(approveOut.includes('Plan approved and locked'));

    const checkOut = runCli(['check', '--dir', dir, '--json'], dir);
    const parsed = JSON.parse(checkOut);
    assert.strictEqual(parsed.status, 'PASS');
    assert.strictEqual(parsed.blockedCount, 0);

    const receiptOut = runCli(['receipt', '--dir', dir, '--format', 'json'], dir);
    const receipt = JSON.parse(receiptOut);
    assert.strictEqual(receipt.status, 'PASS');
    assert.strictEqual(receipt.receiptHash.length, 64);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
