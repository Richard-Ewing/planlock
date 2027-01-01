import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { approvePlan, detectPlanDrift, extractRelativeImports, readPlanFromRepo } from '../src/index.mjs';

test('extractRelativeImports parses ES imports, re-exports, and CommonJS require', () => {
  const src = `
    import { a } from './priorities.js';
    export * from '../shared/format';
    const c = require('./helper');
    import fs from 'node:fs';
  `;
  const imports = extractRelativeImports(src).sort();
  assert.deepStrictEqual(imports, ['../shared/format', './helper', './priorities.js']);
});

test('detectPlanDrift separates direct goal-mapped files from inferred importing neighbors and handles cycles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-drift-'));
  try {
    fs.mkdirSync(path.join(dir, 'roadmap'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src/tasks'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'src/ui'), { recursive: true });

    const planV1 = `# Work Organizer

## Goals
- [G1] Pick top 3 morning priorities
  - Files: src/tasks/priorities.js
`;
    fs.writeFileSync(path.join(dir, 'roadmap/plan.md'), planV1, 'utf8');
    fs.writeFileSync(
      path.join(dir, 'src/tasks/priorities.js'),
      `import { badge } from '../ui/today-view.js';\nexport const pick = () => badge;\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src/ui/today-view.js'),
      `import { pick } from '../tasks/priorities.js';\nexport const badge = () => pick;\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'src/ui/app.js'),
      `import { badge } from './today-view.js';\nexport const mount = () => badge;\n`,
      'utf8'
    );

    const { lock } = approvePlan(dir);

    // Edit Goal 1 in roadmap/plan.md
    const planV2 = planV1.replace('Pick top 3 morning priorities', 'Pick top 5 priorities sorted by deadline');
    fs.writeFileSync(path.join(dir, 'roadmap/plan.md'), planV2, 'utf8');

    const { plan } = readPlanFromRepo(dir);
    const drift = detectPlanDrift(dir, lock, plan);

    assert.strictEqual(drift.driftedGoals.length, 1);
    assert.strictEqual(drift.driftedGoals[0].id, 'G1');
    assert.deepStrictEqual(drift.directFiles, ['src/tasks/priorities.js']);
    assert.deepStrictEqual(drift.inferredFiles, ['src/ui/app.js', 'src/ui/today-view.js']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
