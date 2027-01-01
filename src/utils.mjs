import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  'dist',
  'build',
  'coverage',
  '.planlock-tmp',
]);

export function normalizeNewlines(text) {
  return String(text ?? '').replace(/\r\n/g, '\n');
}

export function sha256Text(text) {
  return crypto.createHash('sha256').update(normalizeNewlines(text), 'utf8').digest('hex');
}

export function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  // Normalize CRLF for text-like files so Windows and Linux produce identical hashes
  if (!buf.includes(0)) {
    return sha256Text(buf.toString('utf8'));
  }
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function toPosixPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Resolve a relative path strictly inside repoRoot.
 * Rejects absolute paths and directory traversal ("../") outside repoRoot.
 */
export function resolveSafeRepoPath(repoRoot, rawRelPath) {
  const cleaned = String(rawRelPath || '').trim();
  if (!cleaned) {
    throw new Error('Empty path is not allowed.');
  }
  if (path.isAbsolute(cleaned) || /^[a-zA-Z]:/.test(cleaned)) {
    throw new Error(`Absolute path rejected: ${cleaned}`);
  }
  const rootAbs = path.resolve(repoRoot);
  const targetAbs = path.resolve(rootAbs, cleaned);
  const rel = path.relative(rootAbs, targetAbs);
  if (!rel || rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes repository root: ${cleaned}`);
  }
  return {
    absPath: targetAbs,
    relPath: toPosixPath(rel),
  };
}

/**
 * Linear-time single path-segment wildcard matcher (* and ?). Zero regex backtracking.
 */
function matchSegment(pattern, value) {
  let p = 0;
  let v = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (v < value.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === value[v])) {
      p += 1;
      v += 1;
    } else if (p < pattern.length && pattern[p] === '*') {
      starIdx = p;
      matchIdx = v;
      p += 1;
    } else if (starIdx !== -1) {
      p = starIdx + 1;
      matchIdx += 1;
      v = matchIdx;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === '*') p += 1;
  return p === pattern.length;
}

/**
 * Polynomial O(P*S) ReDoS-immune glob matcher supporting **, *, and ?.
 */
export function matchGlob(relPath, globPattern) {
  const valueSegs = toPosixPath(String(relPath || '').trim()).split('/').filter(Boolean);
  const rawPatSegs = toPosixPath(String(globPattern || '').trim()).split('/').filter(Boolean);

  // Collapse adjacent ** segments (e.g. **/** -> **)
  const patSegs = [];
  for (const seg of rawPatSegs) {
    if (seg === '**' && patSegs[patSegs.length - 1] === '**') continue;
    patSegs.push(seg);
  }

  const m = patSegs.length;
  const n = valueSegs.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint8Array(n + 1));
  dp[0][0] = 1;

  for (let i = 1; i <= m; i++) {
    if (patSegs[i - 1] === '**') {
      dp[i][0] = dp[i - 1][0];
    }
    for (let j = 1; j <= n; j++) {
      if (patSegs[i - 1] === '**') {
        dp[i][j] = dp[i - 1][j] || dp[i][j - 1] ? 1 : 0;
      } else if (dp[i - 1][j - 1] && matchSegment(patSegs[i - 1], valueSegs[j - 1])) {
        dp[i][j] = 1;
      }
    }
  }

  return dp[m][n] === 1;
}

/**
 * Safe glob wrapper implementing .test(str) using the ReDoS-immune DP matcher.
 */
export function globToRegExp(globPattern) {
  const normalized = toPosixPath(String(globPattern || '').trim());
  return {
    source: normalized,
    test(candidate) {
      return matchGlob(candidate, normalized);
    },
  };
}

export function matchesAnyGlob(relPath, globs) {
  const posix = toPosixPath(relPath);
  for (const g of globs || []) {
    if (!g) continue;
    if (matchGlob(posix, g)) return true;
  }
  return false;
}

export function walkRepoFiles(repoRoot, options = {}) {
  const rootAbs = path.resolve(repoRoot);
  const ignoreDirs = options.ignoreDirs || DEFAULT_IGNORE_DIRS;
  const results = [];

  function visit(currentAbs) {
    let entries;
    try {
      entries = fs.readdirSync(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const nextAbs = path.join(currentAbs, entry.name);
      if (entry.isDirectory()) {
        if (ignoreDirs.has(entry.name)) continue;
        visit(nextAbs);
      } else if (entry.isFile()) {
        const rel = toPosixPath(path.relative(rootAbs, nextAbs));
        results.push(rel);
      }
    }
  }

  visit(rootAbs);
  return results;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
