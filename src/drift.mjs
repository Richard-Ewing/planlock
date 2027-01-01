import fs from 'node:fs';
import path from 'node:path';
import { stripJsComments } from './test-tamper.mjs';
import { toPosixPath, walkRepoFiles } from './utils.mjs';

const CODE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'];

/**
 * Extract static relative ES import and CommonJS require specifiers from JS/TS source.
 */
export function extractRelativeImports(source) {
  const clean = stripJsComments(source);
  const specifiers = new Set();

  const patterns = [
    /\bimport\s+(?:[\s\S]{0,160}?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g,
    /\bexport\s+(?:\*|\{[\s\S]{0,160}?\})\s+from\s+['"](\.\.?\/[^'"]+)['"]/g,
    /\brequire\s*\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g,
  ];

  for (const re of patterns) {
    let m;
    while ((m = re.exec(clean)) !== null) {
      specifiers.add(m[1]);
    }
  }
  return [...specifiers];
}

function resolveImportTarget(fromRelPath, specifier, fileSet) {
  const baseDir = path.posix.dirname(toPosixPath(fromRelPath));
  const joined = path.posix.normalize(path.posix.join(baseDir, specifier));
  if (joined.startsWith('..')) return null;

  if (fileSet.has(joined)) return joined;
  for (const ext of CODE_EXTENSIONS) {
    if (fileSet.has(joined + ext)) return joined + ext;
  }
  for (const ext of CODE_EXTENSIONS) {
    const idx = `${joined}/index${ext}`;
    if (fileSet.has(idx)) return idx;
  }
  return null;
}

/**
 * Build a reverse static import adjacency map: targetFile -> Set<filesThatImportTarget>.
 */
export function buildReverseImportGraph(repoRoot, allFiles = null) {
  const rootAbs = path.resolve(repoRoot);
  const files = allFiles || walkRepoFiles(rootAbs);
  const fileSet = new Set(files);
  const reverse = new Map();

  for (const rel of files) {
    const ext = path.posix.extname(rel).toLowerCase();
    if (!CODE_EXTENSIONS.includes(ext)) continue;
    let source;
    try {
      source = fs.readFileSync(path.join(rootAbs, rel), 'utf8');
    } catch {
      continue;
    }
    const imports = extractRelativeImports(source);
    for (const spec of imports) {
      const target = resolveImportTarget(rel, spec, fileSet);
      if (!target || target === rel) continue;
      if (!reverse.has(target)) reverse.set(target, new Set());
      reverse.get(target).add(rel);
    }
  }

  return reverse;
}

/**
 * Detect plan drift between locked goals and current roadmap/plan.md.
 * Explicitly separates:
 *   - directFiles: mapped directly to the changed goal in roadmap/plan.md
 *   - inferredFiles: files discovered via static import graph (cycle-safe BFS, max depth 2)
 */
export function detectPlanDrift(repoRoot, lockData, currentPlan, allFiles = null) {
  const lockedById = new Map((lockData.goals || []).map((g) => [g.id, g]));
  const currentById = new Map((currentPlan.goals || []).map((g) => [g.id, g]));

  const driftedGoals = [];

  for (const [id, lockedGoal] of lockedById.entries()) {
    const cur = currentById.get(id);
    if (!cur) {
      driftedGoals.push({
        id,
        changeType: 'removed',
        previousTitle: lockedGoal.title,
        currentTitle: null,
        directFiles: [...new Set(lockedGoal.files || [])],
      });
    } else if (cur.hash !== lockedGoal.hash) {
      driftedGoals.push({
        id,
        changeType: 'modified',
        previousTitle: lockedGoal.title,
        currentTitle: cur.title,
        directFiles: [...new Set([...(lockedGoal.files || []), ...(cur.files || [])])],
      });
    }
  }

  for (const [id, cur] of currentById.entries()) {
    if (!lockedById.has(id)) {
      driftedGoals.push({
        id,
        changeType: 'added',
        previousTitle: null,
        currentTitle: cur.title,
        directFiles: [...new Set(cur.files || [])],
      });
    }
  }

  if (driftedGoals.length === 0) {
    return {
      planChanged: lockData.planHash !== currentPlan.planHash,
      driftedGoals: [],
      directFiles: [],
      inferredFiles: [],
    };
  }

  const reverseGraph = buildReverseImportGraph(repoRoot, allFiles);
  const allDirect = new Set();
  const allInferred = new Set();

  for (const dg of driftedGoals) {
    const directSet = new Set(dg.directFiles);
    const inferredSet = new Set();

    // Cycle-safe BFS up to depth 2 to surface files importing direct goal files
    const queue = [...directSet].map((file) => ({ file, depth: 0 }));
    const visited = new Set(directSet);

    while (queue.length > 0) {
      const { file, depth } = queue.shift();
      if (depth >= 2) continue;
      const importers = reverseGraph.get(file);
      if (!importers) continue;
      for (const imp of importers) {
        if (visited.has(imp)) continue;
        visited.add(imp);
        inferredSet.add(imp);
        queue.push({ file: imp, depth: depth + 1 });
      }
    }

    dg.inferredFiles = [...inferredSet].sort();
    dg.directFiles = [...directSet].sort();

    for (const f of dg.directFiles) allDirect.add(f);
    for (const f of dg.inferredFiles) {
      if (!allDirect.has(f)) allInferred.add(f);
    }
  }

  return {
    planChanged: lockData.planHash !== currentPlan.planHash,
    driftedGoals,
    directFiles: [...allDirect].sort(),
    inferredFiles: [...allInferred].sort(),
  };
}
