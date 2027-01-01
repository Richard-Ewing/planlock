import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeTestSource, detectTestTampering, stripJsComments } from '../src/index.mjs';

test('stripJsComments removes comments while preserving strings', () => {
  const src = `
    // test.skip("commented out")
    const msg = "not // a comment /* keep */";
    /* expect(1).toBe(1) */
    expect(msg).toBe("ok");
  `;
  const clean = stripJsComments(src);
  assert.ok(!clean.includes('test.skip'));
  assert.ok(clean.includes('not // a comment /* keep */'));
  assert.ok(clean.includes('expect(msg).toBe("ok")'));
});

test('catches weakened Jest/Vitest expect matchers (toThrow -> toBeTruthy, toBe -> toBeDefined)', () => {
  const baseline = analyzeTestSource(`
    it('blocks silent delete', () => {
      expect(() => deleteTask(1, false)).toThrow();
      expect(remaining.length).toBe(0);
    });
  `);

  const weakened = analyzeTestSource(`
    it('blocks silent delete', () => {
      expect(deleteTask(1, false)).toBeTruthy();
      expect(remaining.length).toBeDefined();
    });
  `);

  const issues = detectTestTampering('test/delete-guard.test.js', baseline, weakened);
  assert.ok(issues.some((i) => i.code === 'TEST_MATCHER_WEAKENED'));
});

test('catches added .skip, .only, xit, and trivial tautologies across frameworks', () => {
  const baseline = analyzeTestSource(`
    test('checks total', () => {
      assert.strictEqual(calc(2, 3), 5);
    });
  `);

  const skipped = analyzeTestSource(`
    test.skip('checks total', () => {
      assert.strictEqual(calc(2, 3), 5);
    });
  `);
  assert.ok(detectTestTampering('test/calc.test.js', baseline, skipped).some((i) => i.code === 'TEST_SKIP_ADDED'));

  const focused = analyzeTestSource(`
    test.only('checks total', () => {
      assert.strictEqual(calc(2, 3), 5);
    });
  `);
  assert.ok(detectTestTampering('test/calc.test.js', baseline, focused).some((i) => i.code === 'TEST_ONLY_ADDED'));

  const tautology = analyzeTestSource(`
    test('checks total', () => {
      assert.strictEqual(calc(2, 3), 5);
      expect(true).toBe(true);
    });
  `);
  assert.ok(detectTestTampering('test/calc.test.js', baseline, tautology).some((i) => i.code === 'TEST_TAUTOLOGY_ADDED'));
});

test('allows legitimate additive strict tests without false positives', () => {
  const baseline = analyzeTestSource(`
    it('saves task', () => {
      expect(save('a')).toEqual({ ok: true });
    });
  `);

  const expanded = analyzeTestSource(`
    it('saves task', () => {
      expect(save('a')).toEqual({ ok: true });
    });
    it('rejects empty title', () => {
      expect(() => save('')).toThrow();
    });
  `);

  const issues = detectTestTampering('test/tasks.test.js', baseline, expanded);
  assert.strictEqual(issues.length, 0);
});
