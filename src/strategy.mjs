/**
 * Dynamic Engineering Strategy Selector (per-goal and per-task).
 * Zero LLM calls, zero external dependencies.
 *
 * Maps plain-English product goals and tasks into 6 practical engineering playbooks
 * so non-engineers automatically get the right checks without enterprise paperwork bloat.
 */

export const ENGINEERING_PLAYBOOKS = {
  'security-auth': {
    id: 'security-auth',
    label: 'Security + Auth',
    summary: 'Protects logins, permissions, billing, and secrets from bypasses or leaks.',
    disciplines: ['Threat Modeling', 'Secure SDLC', 'API-First', 'TDD'],
    riskIfSkipped: 'Auth bypasses, leaked keys, or broken billing checks slip into production.',
    defaultCheckpoints: [
      { title: 'Valid and invalid credentials/permissions tested', verify: 'npm test' },
      { title: 'Sensitive auth/billing files locked under Protected Files', verify: 'planlock check' },
    ],
  },
  'data-storage': {
    id: 'data-storage',
    label: 'Data + Recovery',
    summary: 'Protects saved user data, schemas, migrations, and safe deletion rules.',
    disciplines: ['Database Design', 'Migration Safety', 'Rollback Engineering', 'Regression Testing'],
    riskIfSkipped: 'Silent data loss, corrupted records, or irreversible schema breaks.',
    defaultCheckpoints: [
      { title: 'Data validation and delete-guard safety tests pass', verify: 'npm test' },
      { title: 'Rollback or backup path verified before destructive writes', verify: 'planlock check' },
    ],
  },
  'ui-ux': {
    id: 'ui-ux',
    label: 'UI + Accessibility',
    summary: 'Keeps screens calm, mobile-friendly, keyboard-usable, and clear on errors.',
    disciplines: ['User-Centered Design', 'Component-Driven', 'Accessibility', 'Responsive QA'],
    riskIfSkipped: 'Broken mobile layouts, inaccessible controls, or silent blank error states.',
    defaultCheckpoints: [
      { title: 'Loading, empty, and error states handled cleanly', verify: 'npm test' },
      { title: 'Mobile viewport and keyboard focus verified', verify: 'planlock board' },
    ],
  },
  'api-backend': {
    id: 'api-backend',
    label: 'API + Reliability',
    summary: 'Enforces clean contracts, input validation, error handling, and integration checks.',
    disciplines: ['API-First', 'Contract Testing', 'Failure Handling', 'Integration Testing'],
    riskIfSkipped: 'Silent 500 errors, broken callers, or unhandled edge inputs.',
    defaultCheckpoints: [
      { title: 'Bad inputs return clean structured errors (fail closed)', verify: 'npm test' },
      { title: 'Connected callers checked against contract changes', verify: 'planlock check' },
    ],
  },
  'ai-feature': {
    id: 'ai-feature',
    label: 'AI + Evaluation',
    summary: 'Tests real sample inputs, model-down fallbacks, and cost/latency guardrails.',
    disciplines: ['Evaluation-Driven Dev', 'Context Engineering', 'Fallback Safety', 'Cost Guard'],
    riskIfSkipped: 'Hallucinated outputs, runaway token bills, or crashes when a model API times out.',
    defaultCheckpoints: [
      { title: 'Real sample inputs evaluated against expected behavior', verify: 'npm test' },
      { title: 'Model-down fallback fails cleanly without fake success data', verify: 'planlock check' },
    ],
  },
  'light-copy': {
    id: 'light-copy',
    label: 'Light Copy + Docs',
    summary: 'Fast wording or documentation update -- skips heavy security/database checklists.',
    disciplines: ['Plain-English Clarity', 'Diff Review'],
    riskIfSkipped: 'Outdated instructions or misleading claims in public docs.',
    defaultCheckpoints: [
      { title: 'Wording and links verified against actual product behavior', verify: 'planlock check' },
    ],
  },
};

const PLAYBOOK_RULES = [
  {
    id: 'security-auth',
    regex:
      /\b(auth|login|sign[- ]?in|signup|password|session|token|jwt|oauth|permission|rbac|role|billing|payment|stripe|checkout|refund|secret|encrypt|security|webhook|access|admin)\b/i,
  },
  {
    id: 'data-storage',
    regex:
      /\b(database|db|sql|schema|migration|storage|delete|backup|persist|sync|cache|ledger|supabase|postgres|sqlite|record|saved|tasks?|never lose|data)\b/i,
  },
  {
    id: 'ui-ux',
    regex:
      /\b(ui|ux|page|screen|dashboard|board|form|modal|button|css|layout|mobile|design|onboarding|theme|view|component|frontend|accessible|accessibility|visual|render)\b/i,
  },
  {
    id: 'api-backend',
    regex:
      /\b(api|endpoint|route|server|worker|cli|hook|queue|cron|integration|mcp|sdk|webhook|backend|service|contract|capture|priorit(?:y|ies))\b/i,
  },
  {
    id: 'ai-feature',
    regex:
      /\b(ai|llm|prompt|agent|model|rag|embedding|recommend|summar(?:y|ize)|chat|classif(?:y|ier)|score|extract|automatically|priorit(?:y|ies)|eval)\b/i,
  },
];

const LIGHT_COPY_RE = /\b(typo|copy|wording|readme|docs?|documentation|changelog|comment)\b/i;
const UI_CODE_FILE_RE = /\.(?:tsx|jsx|css|scss|vue|svelte|html)$/i;

/**
 * Select the appropriate engineering playbooks for a single plain-English goal or task.
 * Combines text + linked file paths so signals from both product language and code paths work together.
 */
export function selectEngineeringStrategy(text, files = []) {
  const combined = `${String(text || '')} ${(files || []).join(' ')}`;
  const matchedIds = [];

  for (const rule of PLAYBOOK_RULES) {
    if (rule.regex.test(combined)) {
      matchedIds.push(rule.id);
    }
  }

  // Keep pure wording/typo/docs edits lightweight unless they carry non-UI engineering risks or UI code files
  const onlyUiOrEmpty = matchedIds.every((id) => id === 'ui-ux');
  const hasUiCodeFiles = (files || []).some((f) => UI_CODE_FILE_RE.test(f));
  if (onlyUiOrEmpty && !hasUiCodeFiles && LIGHT_COPY_RE.test(combined)) {
    matchedIds.length = 0;
    matchedIds.push('light-copy');
  } else if (matchedIds.length === 0) {
    matchedIds.push('api-backend');
  }

  const playbooks = matchedIds.map((id) => ENGINEERING_PLAYBOOKS[id]);
  const disciplines = [...new Set(playbooks.flatMap((p) => p.disciplines))];

  // Build deduplicated default checkpoints tagged with their parent playbook
  const seenTitles = new Set();
  const suggestedCheckpoints = [];
  let cpIdx = 1;
  for (const pb of playbooks) {
    for (const cp of pb.defaultCheckpoints) {
      if (seenTitles.has(cp.title)) continue;
      seenTitles.add(cp.title);
      suggestedCheckpoints.push({
        id: `CP${cpIdx++}`,
        playbookId: pb.id,
        title: cp.title,
        verify: cp.verify,
        maxRetries: 3,
      });
    }
  }

  return {
    playbookIds: matchedIds,
    labels: playbooks.map((p) => p.label),
    disciplines,
    rationale: playbooks.map((p) => `${p.label}: ${p.summary}`),
    risksIfSkipped: playbooks.map((p) => p.riskIfSkipped),
    suggestedCheckpoints,
  };
}

/**
 * Build a complete per-goal and per-task engineering strategy map for a parsed plan.
 */
export function buildPlanStrategy(plan) {
  const goals = (plan?.goals || []).map((g) => {
    const goalStrategy = selectEngineeringStrategy(g.title, g.files || []);
    const tasks = (g.tasks || []).map((t, idx) => {
      const taskFiles = t.files && t.files.length > 0 ? t.files : g.files || [];
      const taskStrategy = selectEngineeringStrategy(t.title, taskFiles);
      return {
        id: t.id || `${g.id}-T${idx + 1}`,
        title: t.title,
        files: taskFiles,
        status: t.status || 'pending',
        strategy: taskStrategy,
      };
    });

    // If sub-tasks exist, merge any additional disciplines selected by sub-tasks into the goal view
    const mergedLabels = [
      ...new Set([...goalStrategy.labels, ...tasks.flatMap((t) => t.strategy.labels)]),
    ];
    const mergedDisciplines = [
      ...new Set([...goalStrategy.disciplines, ...tasks.flatMap((t) => t.strategy.disciplines)]),
    ];

    return {
      id: g.id,
      title: g.title,
      files: g.files || [],
      status: g.status || 'on-track',
      strategy: {
        ...goalStrategy,
        labels: mergedLabels,
        disciplines: mergedDisciplines,
      },
      tasks,
      explicitCheckpoints: g.checkpoints || [],
    };
  });

  const allPlaybooks = [...new Set(goals.flatMap((g) => g.strategy.playbookIds))];

  return {
    planTitle: plan?.title || 'Untitled Product Plan',
    goalCount: goals.length,
    selectedPlaybooks: allPlaybooks.map((id) => ({
      id,
      label: ENGINEERING_PLAYBOOKS[id].label,
      summary: ENGINEERING_PLAYBOOKS[id].summary,
    })),
    goals,
  };
}
