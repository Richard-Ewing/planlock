import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyzeTestSource,
  detectTestTampering,
  generateReceipt,
  globToRegExp,
  openLoopbackUrl,
  parsePlanMarkdown,
  stripJsComments,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '..', 'bin', 'cli.mjs');

test('globToRegExp resists pathological repeated **/ patterns without ReDoS', () => {
  const pat = '**/'.repeat(30) + 'x';
  const str = 'a/'.repeat(30) + 'b';
  const re = globToRegExp(pat);
  const t0 = performance.now();
  const matched = re.test(str);
  const dt = performance.now() - t0;
  assert.strictEqual(matched, false);
  assert.ok(dt < 50, `Expected linear-time glob under 50ms, got ${dt.toFixed(2)}ms`);
});

test('nested-parenthesis expect calls are parsed and downgrades caught', () => {
  const b1 = analyzeTestSource(`it('t', () => { expect(svc.get(1).items()).toEqual([1, 2]); });`);
  const b2 = analyzeTestSource(`it('t', () => { expect(svc.get(1).items()).toBeDefined(); });`);
  assert.strictEqual(b1.strictCount, 1);
  assert.strictEqual(b2.looseCount, 1);
  const issues = detectTestTampering('test/nested.test.js', b1, b2);
  assert.ok(issues.some((i) => i.code === 'TEST_MATCHER_WEAKENED'));
});

test('medium-to-loose matcher downgrades (toBeGreaterThan -> toBeDefined) are caught', () => {
  const m1 = analyzeTestSource(`it('t', () => { expect(n).toBeGreaterThan(5); expect(err).toBeNull(); });`);
  const m2 = analyzeTestSource(`it('t', () => { expect(n).toBeDefined(); expect(err).toBeTruthy(); });`);
  const issues = detectTestTampering('test/medium.test.js', m1, m2);
  assert.ok(issues.some((i) => i.code === 'TEST_MATCHER_WEAKENED'));
});

test('stripJsComments preserves regex literals with // and apostrophes', () => {
  const s1 = `expect(url).toMatch(/https:\\/\\/a\\.com/); expect(x).toBe(1);`;
  const r1 = stripJsComments(s1);
  assert.ok(r1.includes('expect(x).toBe(1)'));

  const s2 = `expect(msg).toMatch(/don't/); // test.skip('x', () => {})\nexpect(x).toBe(1);`;
  const inv = analyzeTestSource(s2);
  assert.strictEqual(inv.skipCount, 0);
  assert.strictEqual(inv.strictCount, 2);
});

test('object literal { skip: true } inside test callback does not false-positive as skipped test', () => {
  const inv = analyzeTestSource(`
    test('filters rows', t => {
      const opt = { skip: true };
      assert.strictEqual(opt.skip, true);
    });
  `);
  assert.strictEqual(inv.skipCount, 0);

  const realSkip = analyzeTestSource(`
    test('skipped via options', { skip: true }, () => {
      assert.strictEqual(1, 1);
    });
  `);
  assert.strictEqual(realSkip.skipCount, 1);
});

test('CLI supports --version and demo --json cleanly', () => {
  const ver = execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim();
  assert.match(ver, /^\d+\.\d+\.\d+$/);

  const demoJson = execFileSync(process.execPath, [cliPath, 'demo', '--json'], { encoding: 'utf8' });
  const parsed = JSON.parse(demoJson);
  assert.strictEqual(parsed.cleanCheck.status, 'PASS');
  assert.ok(parsed.caughtCheck.blockedCount >= 2);
});

test('generateReceipt handles uninitialized directory without throwing', () => {
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-empty-'));
  try {
    const { receipt, markdown } = generateReceipt(emptyDir);
    assert.strictEqual(receipt.status, 'BLOCKED');
    assert.ok(markdown.includes('Hold Launch'));
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test('goal hash changes when mapped Files change even if title is unchanged', () => {
  const p1 = parsePlanMarkdown('# App\n\n## Goals\n- [G1] Ship fast\n  - Files: src/a.js\n');
  const p2 = parsePlanMarkdown('# App\n\n## Goals\n- [G1] Ship fast\n  - Files: src/b.js\n');
  assert.notStrictEqual(p1.goals[0].hash, p2.goals[0].hash);
});

test('openLoopbackUrl rejects non-loopback URLs and invalid ports', () => {
  assert.throws(() => openLoopbackUrl('https://evil.example.com'), /non-loopback/);
  assert.throws(() => openLoopbackUrl('http://127.0.0.1:4173/&calc'), /non-loopback/);
  assert.throws(() => openLoopbackUrl('http://127.0.0.1:99999'), /non-loopback/);
  assert.throws(() => openLoopbackUrl('http://127.0.0.1:04173'), /non-loopback/);
  assert.throws(() => openLoopbackUrl('http://127.0.0.1:0'), /non-loopback/);
  assert.throws(() => openLoopbackUrl('file:///etc/passwd'), /non-loopback/);
});

test('CLI board --demo --no-open serves FocusBoard caught issues on loopback and exits cleanly', async () => {
  const isolatedTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-test-iso-'));
  const child = spawn(process.execPath, [cliPath, 'board', '--demo', '--no-open', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TEMP: isolatedTmp, TMP: isolatedTmp, TMPDIR: isolatedTmp },
  });

  let out = '';
  let errOut = '';
  child.stderr.on('data', (chunk) => {
    errOut += chunk.toString();
  });

  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for board --demo. stdout=${out} stderr=${errOut}`)),
        8000
      );
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.stdout.on('data', (chunk) => {
        out += chunk.toString();
        const m = out.match(/(http:\/\/127\.0\.0\.1:[1-9]\d{0,4})(?=\s|\r|\n)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`board --demo exited early with code ${code}: stdout=${out} stderr=${errOut}`));
      });
    });

    const res = await fetch(url + '/', { headers: { Connection: 'close' } });
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('AI Work Organizer'));
    assert.ok(html.includes('Stopped edit to a protected file'));
    assert.ok(html.includes('Stopped AI from skipping a test'));
  } finally {
    if (child.exitCode === null && !child.killed) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    fs.rmSync(isolatedTmp, { recursive: true, force: true });
  }
});
