import fs from 'node:fs';
import path from 'node:path';

const START_MARKER = '# planlock-hook:start';
const END_MARKER = '# planlock-hook:end';

function buildHookBlock({ strictDrift = false } = {}) {
  const flags = strictDrift ? ' --strict-drift' : '';
  return [
    START_MARKER,
    `planlock check${flags} || exit 1`,
    END_MARKER,
  ].join('\n');
}

function getHookPaths(repoRoot) {
  const rootAbs = path.resolve(repoRoot);
  const gitDir = path.join(rootAbs, '.git');
  if (!fs.existsSync(gitDir)) {
    return { hasGit: false, hooksDir: null, hookPath: null };
  }
  const hooksDir = path.join(gitDir, 'hooks');
  return { hasGit: true, hooksDir, hookPath: path.join(hooksDir, 'pre-commit') };
}

export function getPreCommitHookStatus(repoRoot) {
  const { hasGit, hookPath } = getHookPaths(repoRoot);
  if (!hasGit) return { hasGit: false, installed: false, hookPath: null };
  if (!fs.existsSync(hookPath)) return { hasGit: true, installed: false, hookPath };
  const content = fs.readFileSync(hookPath, 'utf8');
  return {
    hasGit: true,
    installed: content.includes(START_MARKER) && content.includes(END_MARKER),
    hookPath,
  };
}

export function installPreCommitHook(repoRoot, options = {}) {
  const { hasGit, hooksDir, hookPath } = getHookPaths(repoRoot);
  if (!hasGit) {
    throw new Error(`No .git directory found in ${path.resolve(repoRoot)}`);
  }

  fs.mkdirSync(hooksDir, { recursive: true });
  const block = buildHookBlock({ strictDrift: Boolean(options.strictDrift) });

  let next;
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    const startIdx = existing.indexOf(START_MARKER);
    const endIdx = existing.indexOf(END_MARKER);
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      next =
        existing.slice(0, startIdx).trimEnd() +
        '\n\n' +
        block +
        '\n' +
        existing.slice(endIdx + END_MARKER.length).replace(/^\r?\n/, '');
    } else {
      next = existing.trimEnd() + '\n\n' + block + '\n';
    }
  } else {
    next = '#!/bin/sh\nset -e\n\n' + block + '\n';
  }

  fs.writeFileSync(hookPath, next, 'utf8');
  try {
    fs.chmodSync(hookPath, 0o755);
  } catch {
    // chmod may be a no-op on Windows filesystems
  }

  return { installed: true, hookPath };
}

export function uninstallPreCommitHook(repoRoot) {
  const { hasGit, hookPath } = getHookPaths(repoRoot);
  if (!hasGit || !fs.existsSync(hookPath)) {
    return { removed: false, hookPath };
  }

  const existing = fs.readFileSync(hookPath, 'utf8');
  const startIdx = existing.indexOf(START_MARKER);
  const endIdx = existing.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { removed: false, hookPath };
  }

  const remaining = (existing.slice(0, startIdx) + existing.slice(endIdx + END_MARKER.length)).trim();
  if (!remaining || remaining === '#!/bin/sh' || remaining === '#!/bin/sh\nset -e') {
    fs.unlinkSync(hookPath);
  } else {
    fs.writeFileSync(hookPath, remaining + '\n', 'utf8');
  }
  return { removed: true, hookPath };
}
