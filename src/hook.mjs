import fs from 'node:fs';
import path from 'node:path';

const START_MARKER = '# planlock-hook:start';
const END_MARKER = '# planlock-hook:end';
const DEFAULT_FALLBACK = 'npx --yes github:Richard-Ewing/planlock';

function buildHookBlock({ strictDrift = false, command = null } = {}) {
  const flags = strictDrift ? ' --strict-drift' : '';
  const body = command
    ? `${command} check${flags} || exit 1`
    : [
        'if command -v planlock >/dev/null 2>&1; then',
        `  planlock check${flags} || exit 1`,
        'else',
        `  ${DEFAULT_FALLBACK} check${flags} || exit 1`,
        'fi',
      ].join('\n');
  return [START_MARKER, body, END_MARKER].join('\n');
}

function resolveGitDir(rootAbs) {
  const dotGit = path.join(rootAbs, '.git');
  if (!fs.existsSync(dotGit)) return null;
  const stats = fs.statSync(dotGit);
  if (stats.isDirectory()) return dotGit;
  if (!stats.isFile()) {
    throw new Error(`Unsupported .git entry at ${dotGit}`);
  }
  const content = fs.readFileSync(dotGit, 'utf8').trim();
  const match = /^gitdir:\s*(.+)$/im.exec(content);
  if (!match) {
    throw new Error(`Could not resolve gitdir from ${dotGit}`);
  }
  const rawGitDir = match[1].trim();
  const resolved = path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(rootAbs, rawGitDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error(`Resolved gitdir does not exist or is not a directory: ${resolved}`);
  }
  return resolved;
}

function getHookPaths(repoRoot) {
  const rootAbs = path.resolve(repoRoot);
  const gitDir = resolveGitDir(rootAbs);
  if (!gitDir) {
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
  const block = buildHookBlock({
    strictDrift: Boolean(options.strictDrift),
    command: options.command ? String(options.command) : null,
  });

  let next;
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    const startIdx = existing.indexOf(START_MARKER);
    const endIdx = existing.indexOf(END_MARKER);
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      const before = existing.slice(0, startIdx).trimEnd();
      const after = existing.slice(endIdx + END_MARKER.length).replace(/^\r?\n/, '');
      if (!before) {
        next = '#!/bin/sh\nset -e\n\n' + block + '\n' + after;
      } else {
        const header = before.startsWith('#!') ? before : `#!/bin/sh\nset -e\n\n${before}`;
        next = header + '\n\n' + block + '\n' + after;
      }
    } else {
      const trimmed = existing.trimEnd();
      next = trimmed
        ? (trimmed.startsWith('#!') ? trimmed : `#!/bin/sh\nset -e\n\n${trimmed}`) + '\n\n' + block + '\n'
        : '#!/bin/sh\nset -e\n\n' + block + '\n';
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
