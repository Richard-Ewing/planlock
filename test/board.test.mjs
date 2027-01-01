import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDemoWorkspace, startBoardServer } from '../src/index.mjs';

test('startBoardServer serves real repository state on 127.0.0.1 and handles POST /api/check', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-board-'));
  let handle;
  try {
    createDemoWorkspace(dir, { withIssues: false });
    handle = await startBoardServer(dir, { port: 0 });

    const htmlRes = await fetch(handle.url + '/');
    assert.strictEqual(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('AI Work Organizer'));
    assert.ok(html.includes('Guardrails verified (4/4)'));
    assert.ok(html.includes('Launch Receipt Evidence'));
    assert.ok(html.includes('Capture a new task in under 3 seconds'));

    const stateRes = await fetch(handle.url + '/api/state');
    assert.strictEqual(stateRes.status, 200);
    const state = await stateRes.json();
    assert.strictEqual(state.check.status, 'PASS');
    assert.strictEqual(state.check.goals.length, 3);

    const postCheck = await fetch(handle.url + '/api/check', { method: 'POST' });
    assert.strictEqual(postCheck.status, 200);
    const checkJson = await postCheck.json();
    assert.strictEqual(checkJson.passedChecks, 4);
  } finally {
    if (handle) await handle.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
