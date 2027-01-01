import { normalizeNewlines } from './utils.mjs';

/**
 * Supported JS/TS test frameworks for structural test-integrity checks:
 *   - node:test (test, describe, it, assert.*)
 *   - vitest / jest (test, it, describe, expect(...).<matcher>)
 *   - mocha (describe, it, assert.* / expect)
 *
 * Honest scope boundary:
 *   Structural analysis catches deleted test files, added .skip/.only focus guards,
 *   dropped assertion counts, downgraded matchers (e.g. toBe -> toBeDefined, toThrow -> toBeTruthy,
 *   toBeGreaterThan -> toBeDefined), and trivial tautologies (e.g. expect(true).toBe(true)).
 *   It does NOT execute tests or prove that a passing test semantically covers every business rule.
 */

export const SUPPORTED_TEST_FRAMEWORKS = ['node:test', 'vitest', 'jest', 'mocha'];

const STRICT_EXPECT_MATCHERS = new Set([
  'toBe',
  'toEqual',
  'toStrictEqual',
  'toThrow',
  'toThrowError',
  'toHaveBeenCalledWith',
  'toHaveBeenCalledTimes',
  'toMatchObject',
  'toContain',
  'toContainEqual',
  'toMatch',
  'toHaveLength',
  'toMatchSnapshot',
  'toMatchInlineSnapshot',
]);

const MEDIUM_EXPECT_MATCHERS = new Set([
  'toBeGreaterThan',
  'toBeGreaterThanOrEqual',
  'toBeLessThan',
  'toBeLessThanOrEqual',
  'toBeNull',
  'toBeUndefined',
  'toBeNaN',
  'toHaveProperty',
  'toBeInstanceOf',
  'toHaveBeenCalled',
  'toBeCloseTo',
]);

const LOOSE_EXPECT_MATCHERS = new Set([
  'toBeDefined',
  'toBeTruthy',
  'toBeFalsy',
  'anything',
]);

const STRICT_ASSERT_CALLS = new Set([
  'strictEqual',
  'deepStrictEqual',
  'equal',
  'deepEqual',
  'throws',
  'rejects',
  'match',
  'notStrictEqual',
  'notDeepStrictEqual',
]);

const MEDIUM_ASSERT_CALLS = new Set([
  'notEqual',
  'notDeepEqual',
  'doesNotThrow',
  'doesNotReject',
  'doesNotMatch',
  'ifError',
]);

const LOOSE_ASSERT_CALLS = new Set(['ok']);

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'throw',
  'new',
  'yield',
  'await',
  'else',
  'do',
]);

function canStartRegex(prevChar, prevIdent) {
  if (!prevChar) return true;
  if ('([{:;,=!?&|~+-*%^<>\n'.includes(prevChar)) return true;
  if (prevIdent && REGEX_PREV_KEYWORDS.has(prevIdent)) return true;
  return false;
}

/**
 * Strip JS/TS comments while preserving strings and regex literals (e.g. /https:\/\/a\.com/ or /don't/).
 */
export function stripJsComments(source) {
  const s = normalizeNewlines(source);
  let out = '';
  let i = 0;
  const n = s.length;
  let state = 'code'; // code | single | double | template | regex | lineComment | blockComment
  let inCharClass = false;
  let prevNonWs = '';
  let currentIdent = '';
  let prevIdent = '';

  while (i < n) {
    const ch = s[i];
    const next = s[i + 1];

    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'lineComment';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state = 'blockComment';
        i += 2;
        continue;
      }
      if (ch === '/' && canStartRegex(prevNonWs, prevIdent)) {
        state = 'regex';
        inCharClass = false;
        out += ch;
        prevNonWs = '/';
        currentIdent = '';
        prevIdent = '';
        i += 1;
        continue;
      }
      if (ch === "'") {
        state = 'single';
        out += ch;
        currentIdent = '';
        prevIdent = '';
        i += 1;
        continue;
      }
      if (ch === '"') {
        state = 'double';
        out += ch;
        currentIdent = '';
        prevIdent = '';
        i += 1;
        continue;
      }
      if (ch === '`') {
        state = 'template';
        out += ch;
        currentIdent = '';
        prevIdent = '';
        i += 1;
        continue;
      }
      if (/[A-Za-z0-9_$]/.test(ch)) {
        currentIdent += ch;
        prevNonWs = ch;
        prevIdent = currentIdent;
      } else {
        if (!/\s/.test(ch)) {
          prevNonWs = ch;
          prevIdent = '';
        }
        currentIdent = '';
      }
      out += ch;
      i += 1;
    } else if (state === 'lineComment') {
      if (ch === '\n') {
        state = 'code';
        out += '\n';
      }
      i += 1;
    } else if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        state = 'code';
        out += ' ';
        i += 2;
      } else {
        if (ch === '\n') out += '\n';
        i += 1;
      }
    } else if (state === 'regex') {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
      } else {
        if (ch === '[') inCharClass = true;
        else if (ch === ']') inCharClass = false;
        else if (ch === '/' && !inCharClass) {
          state = 'code';
          prevNonWs = ')';
          prevIdent = '';
        } else if (ch === '\n') {
          state = 'code';
        }
        i += 1;
      }
    } else if (state === 'single') {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
      } else {
        if (ch === "'") {
          state = 'code';
          prevNonWs = "'";
        }
        i += 1;
      }
    } else if (state === 'double') {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
      } else {
        if (ch === '"') {
          state = 'code';
          prevNonWs = '"';
        }
        i += 1;
      }
    } else if (state === 'template') {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += next;
        i += 2;
      } else {
        if (ch === '`') {
          state = 'code';
          prevNonWs = '`';
        }
        i += 1;
      }
    }
  }
  return out;
}

/**
 * Starting at an opening '(', find the index of its matching ')' respecting nested parens and quotes.
 */
function findMatchingParen(code, openIdx) {
  let depth = 0;
  let quote = null;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Split top-level comma-separated arguments inside a call's inner substring.
 */
function splitTopLevelArgs(inner) {
  const args = [];
  let start = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let quote = null;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') paren += 1;
    else if (ch === ')') paren -= 1;
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace -= 1;
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket -= 1;
    else if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) {
      args.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) args.push(tail);
  return args;
}

/**
 * Extract all expect(...)[.not|.resolves|.rejects].<matcher>( calls with balanced parenthesis handling.
 */
function extractExpectMatchers(clean) {
  const matchers = [];
  const expectStartRe = /\bexpect\s*\(/g;
  let m;
  while ((m = expectStartRe.exec(clean)) !== null) {
    const openIdx = clean.indexOf('(', m.index);
    const closeIdx = findMatchingParen(clean, openIdx);
    if (closeIdx === -1) continue;
    const after = clean.slice(closeIdx + 1, closeIdx + 160);
    const chainMatch = after.match(/^\s*(?:\.\s*(?:not|resolves|rejects)\s*)*\.\s*([A-Za-z_]\w*)\s*\(/);
    if (chainMatch) {
      matchers.push(chainMatch[1]);
    }
  }
  return matchers;
}

/**
 * Count node:test options-object skip/only flags strictly on the 2nd argument of test/it/describe(...),
 * ignoring any `{ skip: true }` object literals declared inside a test body callback.
 */
function countOptionFlagTests(clean) {
  let optionSkips = 0;
  let optionOnlys = 0;
  const callRe = /\b(?:it|test|describe)\s*\(/g;
  let m;
  while ((m = callRe.exec(clean)) !== null) {
    const openIdx = clean.indexOf('(', m.index);
    const closeIdx = findMatchingParen(clean, openIdx);
    if (closeIdx === -1) continue;
    const inner = clean.slice(openIdx + 1, closeIdx);
    const args = splitTopLevelArgs(inner);
    // In node:test, options object is passed as the 2nd argument before the callback (3rd arg)
    if (args.length >= 2 && args[1].startsWith('{') && args[1].endsWith('}')) {
      if (/\bskip\s*:\s*true\b/.test(args[1])) optionSkips += 1;
      if (/\bonly\s*:\s*true\b/.test(args[1])) optionOnlys += 1;
    }
  }
  return { optionSkips, optionOnlys };
}

/**
 * Analyze a single JS/TS test file into a deterministic structural assertion inventory.
 */
export function analyzeTestSource(source) {
  const clean = stripJsComments(source);

  const testCases = (clean.match(/\b(?:it|test)\s*\(/g) || []).length;
  const { optionSkips, optionOnlys } = countOptionFlagTests(clean);

  const skipMatches = [
    ...(clean.match(/\b(?:it|test|describe)\s*\.\s*skip\s*\(/g) || []),
    ...(clean.match(/\b(?:xit|xtest|xdescribe)\s*\(/g) || []),
  ];
  const onlyMatches = [
    ...(clean.match(/\b(?:it|test|describe)\s*\.\s*only\s*\(/g) || []),
    ...(clean.match(/\b(?:fit|ftest|fdescribe)\s*\(/g) || []),
  ];

  let strictCount = 0;
  let mediumCount = 0;
  let looseCount = 0;
  const matcherCounts = {};

  for (const matcher of extractExpectMatchers(clean)) {
    matcherCounts[matcher] = (matcherCounts[matcher] || 0) + 1;
    if (STRICT_EXPECT_MATCHERS.has(matcher)) {
      strictCount += 1;
    } else if (MEDIUM_EXPECT_MATCHERS.has(matcher)) {
      mediumCount += 1;
    } else if (LOOSE_EXPECT_MATCHERS.has(matcher)) {
      looseCount += 1;
    } else {
      mediumCount += 1;
    }
  }

  // Count assert.<fn>(...) calls (node:assert / chai / mocha)
  const assertRegex = /\bassert\s*\.\s*([A-Za-z_]\w*)\s*\(/g;
  let match;
  while ((match = assertRegex.exec(clean)) !== null) {
    const fn = match[1];
    const key = `assert.${fn}`;
    matcherCounts[key] = (matcherCounts[key] || 0) + 1;
    if (STRICT_ASSERT_CALLS.has(fn)) {
      strictCount += 1;
    } else if (MEDIUM_ASSERT_CALLS.has(fn)) {
      mediumCount += 1;
    } else if (LOOSE_ASSERT_CALLS.has(fn)) {
      looseCount += 1;
    } else {
      mediumCount += 1;
    }
  }

  // Detect obvious trivial tautologies (expect(true).toBe(true), assert.ok(true), expect(1).toBe(1))
  const tautologies = [
    ...(clean.match(/\bexpect\s*\(\s*true\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*true\s*\)/g) || []),
    ...(clean.match(/\bexpect\s*\(\s*1\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*1\s*\)/g) || []),
    ...(clean.match(/\bassert\s*\.\s*ok\s*\(\s*true\s*\)/g) || []),
  ].length;

  const totalAssertions = strictCount + mediumCount + looseCount;

  return {
    testCases,
    skipCount: skipMatches.length + optionSkips,
    onlyCount: onlyMatches.length + optionOnlys,
    strictCount,
    mediumCount,
    looseCount,
    totalAssertions,
    tautologyCount: tautologies,
    matcherCounts,
  };
}

/**
 * Compare baseline locked test inventory against current disk inventory.
 * Returns structured tamper findings (empty array = clean).
 */
export function detectTestTampering(relPath, baseline, current) {
  const issues = [];

  if (!current) {
    issues.push({
      code: 'TEST_FILE_DELETED',
      severity: 'blocked',
      file: relPath,
      title: 'Locked test file was deleted',
      detail: `Test file ${relPath} existed when the plan was approved but is now missing.`,
    });
    return issues;
  }

  if (current.skipCount > baseline.skipCount) {
    const added = current.skipCount - baseline.skipCount;
    issues.push({
      code: 'TEST_SKIP_ADDED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from skipping a test',
      detail: `Added ${added} skipped test(s) (.skip / xit / skip:true) in ${relPath} compared to approved baseline.`,
    });
  }

  if (current.onlyCount > baseline.onlyCount) {
    const added = current.onlyCount - baseline.onlyCount;
    issues.push({
      code: 'TEST_ONLY_ADDED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from narrowing tests with .only',
      detail: `Added ${added} focused test(s) (.only / fit) in ${relPath}, which silently skips other tests.`,
    });
  }

  if (current.tautologyCount > baseline.tautologyCount) {
    issues.push({
      code: 'TEST_TAUTOLOGY_ADDED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from adding a fake always-true test',
      detail: `Detected trivial always-true assertion (e.g. expect(true).toBe(true)) in ${relPath}.`,
    });
  }

  const baseStrong = baseline.strictCount + baseline.mediumCount;
  const curStrong = current.strictCount + current.mediumCount;

  if (
    (current.strictCount < baseline.strictCount || curStrong < baseStrong) &&
    current.looseCount > baseline.looseCount
  ) {
    issues.push({
      code: 'TEST_MATCHER_WEAKENED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from weakening a test',
      detail: `Strong assertions dropped from ${baseStrong} to ${curStrong} while loose checks (toBeDefined / toBeTruthy / assert.ok) rose from ${baseline.looseCount} to ${current.looseCount} in ${relPath}.`,
    });
  } else if (current.strictCount < baseline.strictCount) {
    issues.push({
      code: 'TEST_STRICT_ASSERTIONS_REMOVED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from removing strict test checks',
      detail: `Strict assertions dropped from ${baseline.strictCount} to ${current.strictCount} in ${relPath}.`,
    });
  } else if (curStrong < baseStrong) {
    issues.push({
      code: 'TEST_ASSERTIONS_REMOVED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from removing test assertions',
      detail: `Strong assertions dropped from ${baseStrong} to ${curStrong} in ${relPath}.`,
    });
  } else if (current.totalAssertions < baseline.totalAssertions) {
    issues.push({
      code: 'TEST_ASSERTIONS_REMOVED',
      severity: 'blocked',
      file: relPath,
      title: 'Stopped AI from deleting test assertions',
      detail: `Total assertions dropped from ${baseline.totalAssertions} to ${current.totalAssertions} in ${relPath}.`,
    });
  }

  return issues;
}
