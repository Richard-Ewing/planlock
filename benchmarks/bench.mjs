import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { approvePlan, runCheck } from '../src/index.mjs';

/**
 * Reproducible local benchmark for Planlock deterministic checks.
 * Measures 50 iterations across a realistic 40-file repository (25 source files, 10 test files, 5 protected files).
 * Results depend on local disk speed, OS, and repository size -- never extrapolated as a universal guarantee.
 */

const ITERATIONS = 50;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-bench-'));

try {
  fs.mkdirSync(path.join(tmpDir, 'roadmap'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, 'test'), { recursive: true });

  const goalLines = [];
  for (let i = 1; i <= 25; i++) {
    const dep = i > 1 ? `import { fn${i - 1} } from './mod-${i - 1}.js';\n` : '';
    fs.writeFileSync(
      path.join(tmpDir, `src/mod-${i}.js`),
      `${dep}export function fn${i}(x) { return ${i > 1 ? `fn${i - 1}(x) + 1` : 'x + 1'}; }\n`,
      'utf8'
    );
    if (i <= 5) {
      goalLines.push(`- [G${i}] Goal ${i} stays verifiable\n  - Files: src/mod-${i}.js`);
    }
  }

  for (let i = 1; i <= 10; i++) {
    fs.writeFileSync(
      path.join(tmpDir, `test/mod-${i}.test.js`),
      `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('mod ${i}', () => {\n  assert.strictEqual(${i}, ${i});\n  assert.deepStrictEqual([${i}], [${i}]);\n});\n`,
      'utf8'
    );
  }

  const planMd = `# Benchmark Sample App

## What We Are Building
Reproducible 40-file fixture for measuring Planlock check latency.

## Goals
${goalLines.join('\n')}

## Protected Files
- src/mod-1.js
- src/mod-2.js
- src/mod-3.js
- src/mod-4.js
- src/mod-5.js
- test/**/*.test.js
`;
  fs.writeFileSync(path.join(tmpDir, 'roadmap/plan.md'), planMd, 'utf8');
  approvePlan(tmpDir);

  // Warm up 5 runs
  for (let w = 0; w < 5; w++) runCheck(tmpDir);

  const timings = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    const res = runCheck(tmpDir);
    const dt = performance.now() - t0;
    if (res.status !== 'PASS') throw new Error('Expected clean PASS during benchmark');
    timings.push(dt);
  }

  timings.sort((a, b) => a - b);
  const pct = (p) => timings[Math.min(timings.length - 1, Math.floor((p / 100) * timings.length))];

  const summary = {
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    fixtureFiles: 36,
    protectedFiles: 5,
    testFiles: 10,
    iterations: ITERATIONS,
    minMs: Number(timings[0].toFixed(2)),
    p50Ms: Number(pct(50).toFixed(2)),
    p95Ms: Number(pct(95).toFixed(2)),
    maxMs: Number(timings[timings.length - 1].toFixed(2)),
  };

  console.log(JSON.stringify(summary, null, 2));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
