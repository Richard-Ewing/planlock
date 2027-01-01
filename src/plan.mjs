import fs from 'node:fs';
import path from 'node:path';
import { normalizeNewlines, resolveSafeRepoPath, sha256Text, toPosixPath } from './utils.mjs';

export const DEFAULT_PLAN_PATH = 'roadmap/plan.md';
export const DEFAULT_LOCK_PATH = 'plan.lock.json';
export const DEFAULT_CONFIG_PATH = 'planlock.config.json';

export const DEFAULT_TEST_GLOBS = [
  '**/*.test.js',
  '**/*.test.mjs',
  '**/*.test.cjs',
  '**/*.test.ts',
  '**/*.test.tsx',
  '**/*.test.jsx',
  '**/*.spec.js',
  '**/*.spec.mjs',
  '**/*.spec.cjs',
  '**/*.spec.ts',
  '**/*.spec.tsx',
  '**/*.spec.jsx',
  '**/test_*.py',
  '**/*_test.py',
];

export const DEFAULT_CONFIG = {
  planPath: DEFAULT_PLAN_PATH,
  lockPath: DEFAULT_LOCK_PATH,
  testGlobs: DEFAULT_TEST_GLOBS,
  protectedFiles: [],
  writableScope: [],
};

export const DEFAULT_PLAN_MD = `# My Product Plan

## What We Are Building
Describe your product in one or two plain sentences so every AI coding agent knows the real user problem before writing a line of code.

## Goals
- [G1] Capture a user's core workflow clearly without extra steps
  - Files: src/index.js
  - Status: on-track
- [G2] Keep key outputs verifiable before launch
  - Files: src/index.js
  - Status: in-progress

## Protected Files
- plan.lock.json

## Writable Scope
- src/**
- test/**
- roadmap/**
`;

export function loadConfig(repoRoot) {
  const cfgAbs = path.join(path.resolve(repoRoot), DEFAULT_CONFIG_PATH);
  if (!fs.existsSync(cfgAbs)) {
    return { ...DEFAULT_CONFIG };
  }
  const raw = JSON.parse(fs.readFileSync(cfgAbs, 'utf8'));
  return {
    planPath: toPosixPath(raw.planPath || DEFAULT_PLAN_PATH),
    lockPath: toPosixPath(raw.lockPath || DEFAULT_LOCK_PATH),
    testGlobs: Array.isArray(raw.testGlobs) && raw.testGlobs.length > 0 ? raw.testGlobs : DEFAULT_TEST_GLOBS,
    protectedFiles: Array.isArray(raw.protectedFiles) ? raw.protectedFiles.map(toPosixPath) : [],
    writableScope: Array.isArray(raw.writableScope) ? raw.writableScope.map(toPosixPath) : [],
  };
}

/**
 * Parse a plain-English roadmap/plan.md file into structured goals, protected files, and writable scope.
 */
export function parsePlanMarkdown(markdownText, repoRoot = null) {
  const text = normalizeNewlines(markdownText);
  const lines = text.split('\n');

  let title = 'Untitled Product Plan';
  let summaryLines = [];
  const goals = [];
  const protectedFiles = [];
  const writableScope = [];

  let section = '';
  let currentGoal = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (/^#\s+/.test(trimmed) && title === 'Untitled Product Plan') {
      title = trimmed.replace(/^#\s+/, '').trim();
      continue;
    }

    if (/^##\s+/.test(trimmed)) {
      const heading = trimmed.replace(/^##\s+/, '').trim().toLowerCase();
      currentGoal = null;
      if (heading.includes('what we are building') || heading.includes('idea') || heading.includes('summary') || heading.includes('vision')) {
        section = 'summary';
      } else if (heading.includes('goal') || heading.includes('requirement')) {
        section = 'goals';
      } else if (heading.includes('protected')) {
        section = 'protected';
      } else if (heading.includes('writable') || heading.includes('scope')) {
        section = 'writable';
      } else {
        section = 'other';
      }
      continue;
    }

    if (!trimmed) continue;

    if (section === 'summary') {
      summaryLines.push(trimmed);
      continue;
    }

    if (section === 'goals') {
      // Match "- [G1] Title" or "- [R1] Title" or "- **G1**: Title"
      const goalMatch = trimmed.match(/^[-*]\s+(?:\[([A-Za-z]+\d+)\]|([A-Za-z]+\d+):)\s+(.+)$/);
      if (goalMatch) {
        const id = (goalMatch[1] || goalMatch[2]).toUpperCase();
        const description = goalMatch[3].trim();
        currentGoal = {
          id,
          title: description,
          files: [],
          tasks: [],
          checkpoints: [],
          status: 'on-track',
          hash: sha256Text(`${id}:${description}`),
        };
        goals.push(currentGoal);
        continue;
      }

      if (currentGoal) {
        const filesMatch = trimmed.match(/^[-*]?\s*files\s*:\s*(.+)$/i);
        if (filesMatch) {
          const parsedFiles = filesMatch[1]
            .split(',')
            .map((s) => s.trim().replace(/^`|`$/g, ''))
            .filter(Boolean)
            .map((f) => {
              if (repoRoot) {
                return resolveSafeRepoPath(repoRoot, f).relPath;
              }
              return toPosixPath(f);
            });
          currentGoal.files.push(...parsedFiles);
          continue;
        }
        const taskMatch = trimmed.match(/^[-*]?\s*task(?:\s+\[([A-Za-z0-9_-]+)\])?\s*:\s*(.+)$/i);
        if (taskMatch) {
          const rawParts = taskMatch[2].split('|').map((p) => p.trim());
          const taskTitle = rawParts[0];
          const taskFiles = [];
          let taskStatus = 'pending';
          for (const seg of rawParts.slice(1)) {
            const fm = seg.match(/^files\s*:\s*(.+)$/i);
            if (fm) {
              for (const f of fm[1].split(',').map((x) => x.trim().replace(/^`|`$/g, '')).filter(Boolean)) {
                taskFiles.push(repoRoot ? resolveSafeRepoPath(repoRoot, f).relPath : toPosixPath(f));
              }
            }
            const sm = seg.match(/^status\s*:\s*(.+)$/i);
            if (sm) taskStatus = sm[1].trim().toLowerCase();
          }
          currentGoal.tasks.push({
            id: taskMatch[1] ? taskMatch[1].toUpperCase() : `${currentGoal.id}-T${currentGoal.tasks.length + 1}`,
            title: taskTitle,
            files: [...new Set(taskFiles)],
            status: taskStatus,
          });
          continue;
        }
        const cpMatch = trimmed.match(/^[-*]?\s*checkpoint(?:\s+\[([A-Za-z0-9_-]+)\])?\s*:\s*(.+)$/i);
        if (cpMatch) {
          const rawParts = cpMatch[2].split('|').map((p) => p.trim());
          const cpTitle = rawParts[0];
          let verify = 'planlock check';
          let maxRetries = 3;
          let cpStatus = 'pending';
          for (const seg of rawParts.slice(1)) {
            const vm = seg.match(/^verify\s*:\s*(.+)$/i);
            if (vm) verify = vm[1].trim();
            const rm = seg.match(/^maxretries\s*:\s*(\d+)$/i);
            if (rm) maxRetries = Math.max(1, Number(rm[1]));
            const sm = seg.match(/^status\s*:\s*(.+)$/i);
            if (sm) cpStatus = sm[1].trim().toLowerCase();
          }
          currentGoal.checkpoints.push({
            id: cpMatch[1] ? cpMatch[1].toUpperCase() : `${currentGoal.id}-CP${currentGoal.checkpoints.length + 1}`,
            title: cpTitle,
            verify,
            maxRetries,
            status: cpStatus,
          });
          continue;
        }
        const statusMatch = trimmed.match(/^[-*]?\s*status\s*:\s*(.+)$/i);
        if (statusMatch) {
          currentGoal.status = statusMatch[1].trim().toLowerCase();
          continue;
        }
      }
      continue;
    }

    if (section === 'protected') {
      const item = trimmed.match(/^[-*]\s+(.+)$/);
      if (item) {
        const clean = item[1].trim().replace(/^`|`$/g, '');
        if (clean) protectedFiles.push(toPosixPath(clean));
      }
      continue;
    }

    if (section === 'writable') {
      const item = trimmed.match(/^[-*]\s+(.+)$/);
      if (item) {
        const clean = item[1].trim().replace(/^`|`$/g, '');
        if (clean) writableScope.push(toPosixPath(clean));
      }
    }
  }

  // Deduplicate lists deterministically and seal goal hash including mapped files
  const uniqueProtected = [...new Set(protectedFiles)];
  const uniqueWritable = [...new Set(writableScope)];
  for (const g of goals) {
    g.files = [...new Set(g.files)];
    g.hash = sha256Text(`${g.id}:${g.title}|${g.files.slice().sort().join(',')}`);
  }

  return {
    title,
    summary: summaryLines.join(' ').trim(),
    goals,
    protectedFiles: uniqueProtected,
    writableScope: uniqueWritable,
    planHash: sha256Text(text),
    rawText: text,
  };
}

export function readPlanFromRepo(repoRoot, config = null) {
  const cfg = config || loadConfig(repoRoot);
  const { absPath, relPath } = resolveSafeRepoPath(repoRoot, cfg.planPath);
  if (!fs.existsSync(absPath)) {
    return { exists: false, planPath: relPath, plan: null };
  }
  const raw = fs.readFileSync(absPath, 'utf8');
  const plan = parsePlanMarkdown(raw, repoRoot);
  // Merge protected files and writable scope from planlock.config.json if present
  plan.protectedFiles = [...new Set([...plan.protectedFiles, ...(cfg.protectedFiles || [])])];
  plan.writableScope = [...new Set([...plan.writableScope, ...(cfg.writableScope || [])])];
  return { exists: true, planPath: relPath, plan };
}
