import fs from 'node:fs';
import path from 'node:path';
import { getPreCommitHookStatus } from './hook.mjs';
import { readLockFile } from './lock.mjs';
import { loadConfig, readPlanFromRepo } from './plan.mjs';
import { matchesAnyGlob, walkRepoFiles } from './utils.mjs';

const CRITICAL_FILE_RE =
  /(?:^|\/)(?:auth|session|login|token|oauth|billing|payment|stripe|checkout|refund|migration|migrations|schema|delete[-_]?guard|security|permissions?|rbac|middleware|policy)(?:[./_-]|$)/i;

const CODE_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.sql',
  '.java',
  '.rb',
]);

/**
 * Inspect the real repository on disk before creating or updating a plan.
 * Surfaces stack, source/test inventories, suggested protected files, and unknowns.
 */
export function discoverRepository(repoRoot) {
  const rootAbs = path.resolve(repoRoot);
  const cfg = loadConfig(rootAbs);
  const allFiles = walkRepoFiles(rootAbs);
  const fileSet = new Set(allFiles);

  const stack = new Set();

  if (fileSet.has('package.json')) {
    stack.add('Node.js');
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(rootAbs, 'package.json'), 'utf8'));
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.next) stack.add('Next.js');
      if (deps.react) stack.add('React');
      if (deps.typescript) stack.add('TypeScript');
      if (deps.vitest) stack.add('Vitest');
      if (deps.jest) stack.add('Jest');
      if (deps.mocha) stack.add('Mocha');
      if (deps['@supabase/supabase-js']) stack.add('Supabase');
      if (deps.stripe) stack.add('Stripe');
      if (deps.wrangler || deps['@opennextjs/cloudflare']) stack.add('Cloudflare Workers');
    } catch {
      // Ignore malformed package.json during read-only discovery
    }
  }
  if (fileSet.has('tsconfig.json')) stack.add('TypeScript');
  if (fileSet.has('wrangler.jsonc') || fileSet.has('wrangler.toml') || fileSet.has('wrangler.json')) {
    stack.add('Cloudflare Workers');
  }
  if (fileSet.has('pyproject.toml') || fileSet.has('requirements.txt') || allFiles.some((f) => f.endsWith('.py'))) {
    stack.add('Python');
  }
  if (fileSet.has('go.mod')) stack.add('Go');
  if (fileSet.has('Cargo.toml')) stack.add('Rust');
  if (allFiles.some((f) => f.endsWith('.sql'))) stack.add('SQL');
  if (allFiles.some((f) => f.startsWith('.github/workflows/'))) stack.add('GitHub Actions');

  const testFiles = allFiles.filter((rel) => matchesAnyGlob(rel, cfg.testGlobs));
  const testSet = new Set(testFiles);

  const sourceFiles = allFiles.filter((rel) => {
    if (testSet.has(rel)) return false;
    const ext = path.posix.extname(rel).toLowerCase();
    return CODE_EXTS.has(ext);
  });

  const suggestedProtectedFiles = sourceFiles.filter((rel) => CRITICAL_FILE_RE.test(rel)).slice(0, 12);

  const planRes = readPlanFromRepo(rootAbs, cfg);
  const lockRes = readLockFile(rootAbs, cfg);
  let hookStatus = { hasGit: false, installed: false, hookPath: null };
  try {
    hookStatus = getPreCommitHookStatus(rootAbs);
  } catch {
    // Ignore malformed .git during read-only discovery
  }

  const unknowns = [];
  if (!planRes.exists) {
    unknowns.push(`No product plan found at ${planRes.planPath}. Run "planlock init" to create one.`);
  }
  if (planRes.exists && !lockRes.exists) {
    unknowns.push('Plan exists but has not been approved yet. Run "planlock approve" before building.');
  }
  if (testFiles.length === 0) {
    unknowns.push('No JS/TS or Python test files detected yet. Add at least 1 test before sealing critical behavior.');
  }
  if (suggestedProtectedFiles.length > 0 && (!planRes.exists || (planRes.plan?.protectedFiles || []).length === 0)) {
    unknowns.push(
      `Detected ${suggestedProtectedFiles.length} sensitive file(s) (auth/billing/storage/schema) not yet listed under Protected Files.`
    );
  }
  if (hookStatus.hasGit && !hookStatus.installed) {
    unknowns.push('Git repository detected without Planlock pre-commit hook. Run "planlock hook install" to guard commits.');
  }

  const topDirs = [...new Set(allFiles.map((f) => f.split('/')[0]).filter((d) => !d.startsWith('.')))].slice(0, 10);

  return {
    repoName: path.basename(rootAbs),
    discoveredAt: new Date().toISOString(),
    stack: [...stack],
    totalFiles: allFiles.length,
    sourceFileCount: sourceFiles.length,
    testFileCount: testFiles.length,
    testFiles,
    topDirectories: topDirs,
    suggestedProtectedFiles,
    artifacts: {
      hasGit: hookStatus.hasGit,
      hookInstalled: hookStatus.installed,
      hasPlan: planRes.exists,
      hasLock: lockRes.exists,
      planPath: planRes.planPath,
      lockPath: lockRes.lockPath,
    },
    unknowns,
  };
}
