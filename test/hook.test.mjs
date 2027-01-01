import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPreCommitHookStatus, installPreCommitHook, uninstallPreCommitHook } from '../src/hook.mjs';

const CLI = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));

test('installs, reports status, updates idempotently, and removes pre-commit hook', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-hook-'));
  try {
    assert.equal(getPreCommitHookStatus(dir).hasGit, false);
    assert.throws(() => installPreCommitHook(dir), /No \.git directory/);

    fs.mkdirSync(path.join(dir, '.git'));
    assert.equal(getPreCommitHookStatus(dir).installed, false);

    const installed = installPreCommitHook(dir, { strictDrift: true });
    assert.equal(installed.installed, true);
    assert.equal(getPreCommitHookStatus(dir).installed, true);
    assert.ok(fs.readFileSync(installed.hookPath, 'utf8').includes('planlock check --strict-drift'));

    // Reinstall idempotently without duplicating block
    installPreCommitHook(dir, { strictDrift: false });
    const updated = fs.readFileSync(installed.hookPath, 'utf8');
    assert.equal((updated.match(/planlock-hook:start/g) || []).length, 1);
    assert.equal(updated.includes('--strict-drift'), false);

    const removed = uninstallPreCommitHook(dir);
    assert.equal(removed.removed, true);
    assert.equal(fs.existsSync(installed.hookPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('preserves existing pre-commit commands when appending and uninstalling', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-hook-existing-'));
  try {
    const hooksDir = path.join(dir, '.git', 'hooks');
    const hookPath = path.join(hooksDir, 'pre-commit');
    fs.mkdirSync(hooksDir, { recursive: true });
    fs.writeFileSync(hookPath, '#!/bin/sh\necho "existing hook"\n');

    installPreCommitHook(dir);
    const merged = fs.readFileSync(hookPath, 'utf8');
    assert.ok(merged.includes('echo "existing hook"'));
    assert.ok(merged.includes('planlock check'));

    uninstallPreCommitHook(dir);
    assert.equal(fs.existsSync(hookPath), true);
    const after = fs.readFileSync(hookPath, 'utf8');
    assert.ok(after.includes('echo "existing hook"'));
    assert.equal(after.includes('planlock-hook:start'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI hook install/status/uninstall works with --dir and --json', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planlock-hook-cli-'));
  try {
    fs.mkdirSync(path.join(dir, '.git'));
    const installOut = JSON.parse(
      execFileSync(process.execPath, [CLI, 'hook', 'install', '--dir', dir, '--json'], { encoding: 'utf8' })
    );
    assert.equal(installOut.installed, true);

    const statusOut = JSON.parse(
      execFileSync(process.execPath, [CLI, 'hook', 'status', '--dir', dir, '--json'], { encoding: 'utf8' })
    );
    assert.equal(statusOut.installed, true);

    const uninstallOut = JSON.parse(
      execFileSync(process.execPath, [CLI, 'hook', 'uninstall', '--dir', dir, '--json'], { encoding: 'utf8' })
    );
    assert.equal(uninstallOut.removed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
