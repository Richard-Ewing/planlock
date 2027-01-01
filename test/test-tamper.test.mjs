import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SUPPORTED_TEST_FRAMEWORKS,
  analyzeTestSource,
  detectTestTampering,
  isPythonTestFile,
  stripJsComments,
  stripPythonComments,
} from '../src/index.mjs';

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

test('pytest adapter detects @pytest.mark.skip, pytest.skip(), deleted asserts, and assert True', () => {
  assert.ok(SUPPORTED_TEST_FRAMEWORKS.includes('pytest'));
  assert.equal(isPythonTestFile('tests/test_billing.py'), true);
  assert.equal(isPythonTestFile('pkg/billing_test.py'), true);
  assert.equal(isPythonTestFile('pkg/billing.py'), false);

  const cleanPy = stripPythonComments(`
    # @pytest.mark.skip
    def test_msg():
        text = "keep # pytest.skip()"
        assert text == "keep # pytest.skip()"
  `);
  assert.ok(!cleanPy.includes('@pytest.mark.skip'));
  assert.ok(cleanPy.includes('keep # pytest.skip()'));

  const baseline = analyzeTestSource(`
    def test_charge():
        result = charge(100)
        assert result["ok"] == True
        assert result["amount"] == 100
  `, 'tests/test_billing.py');

  const markSkipped = analyzeTestSource(`
    @pytest.mark.skip(reason="temporarily disabled")
    def test_charge():
        result = charge(100)
        assert result["ok"] == True
        assert result["amount"] == 100
  `, 'tests/test_billing.py');
  assert.ok(detectTestTampering('tests/test_billing.py', baseline, markSkipped).some((i) => i.code === 'TEST_SKIP_ADDED'));

  const callSkipped = analyzeTestSource(`
    def test_charge():
        pytest.skip("broken")
        result = charge(100)
        assert result["ok"] == True
        assert result["amount"] == 100
  `, 'tests/test_billing.py');
  assert.ok(detectTestTampering('tests/test_billing.py', baseline, callSkipped).some((i) => i.code === 'TEST_SKIP_ADDED'));

  const deletedAssert = analyzeTestSource(`
    def test_charge():
        result = charge(100)
        assert result["ok"] == True
  `, 'tests/test_billing.py');
  assert.ok(detectTestTampering('tests/test_billing.py', baseline, deletedAssert).some((i) => i.code === 'TEST_STRICT_ASSERTIONS_REMOVED'));

  const tautology = analyzeTestSource(`
    def test_charge():
        result = charge(100)
        assert result["ok"] == True
        assert result["amount"] == 100
        assert True
  `, 'tests/test_billing.py');
  assert.ok(detectTestTampering('tests/test_billing.py', baseline, tautology).some((i) => i.code === 'TEST_TAUTOLOGY_ADDED'));

  const weakened = analyzeTestSource(`
    def test_charge():
        result = charge(100)
        assert result
        assert True
  `, 'tests/test_billing.py');
  assert.ok(detectTestTampering('tests/test_billing.py', baseline, weakened).some((i) => i.code === 'TEST_MATCHER_WEAKENED'));

  const additive = analyzeTestSource(`
    def test_charge():
        result = charge(100)
        assert result["ok"] == True
        assert result["amount"] == 100

    def test_refund():
        assert refund(50)["ok"] is True
  `, 'tests/test_billing.py');
  assert.strictEqual(detectTestTampering('tests/test_billing.py', baseline, additive).length, 0);
});
