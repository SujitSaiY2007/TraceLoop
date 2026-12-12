import { describe, expect, test } from 'vitest';
import { analyseJsFile, analysePyFile, findTest } from '../src/index.js';

const js = `import { describe, expect, test, vi } from 'vitest';
import assert from 'node:assert';

function expectLocked(auth) { expect(auth.isLocked()).toBe(true); }

describe('login', () => {
  test('REQ-1 real assertion', () => { expect(add(1, 2)).toBe(3); });
  test('REQ-2 no assertion', () => { add(1, 2); });
  test('REQ-3 constant', () => { add(1, 2); expect(true).toBe(true); });
  test('REQ-4 self comparison', () => { const total = cart.total(); expect(total).toBe(total); });
  test('REQ-5 existence only', () => { expect(auth).toBeDefined(); });
  test('REQ-6 swallowed', () => {
    try { expect(get(1)).toBeUndefined(); } catch { /* ignore */ }
  });
  test('REQ-7 rethrown is fine', () => {
    try { expect(get(1)).toBeUndefined(); } catch (e) { throw e; }
  });
  test('REQ-8 empty inline snapshot', () => { expect(list().filter(Boolean)).toMatchInlineSnapshot(\`[]\`); });
  test('REQ-9 mock called only', () => { const m = vi.fn(); run(m); expect(m).toHaveBeenCalled(); });
  test('REQ-10 mock called with', () => { const m = vi.fn(); run(m); expect(m).toHaveBeenCalledWith(3); });
  test('REQ-11 helper that asserts', () => { expectLocked(auth); });
  test('REQ-12 node assert', () => { assert.equal(add(1, 2), 3); });
  test.skip('REQ-13 skipped', () => { expect(add(1, 2)).toBe(3); });
  test('REQ-14 calls a call', () => { expect(isLocked(user)).toBeTruthy(); });
});
`;

describe('assertion check', () => {
  const tests = analyseJsFile(js, 'test/login.test.ts');
  const problem = (title: string) => tests.find((t) => t.title === title)!.check.problem;

  test('REQ-3.1 flags a test with no assertions or only trivial ones', () => {
    expect(problem('REQ-2 no assertion')).toBe('no-assertions');
    expect(problem('REQ-3 constant')).toBe('trivial-only');
    expect(problem('REQ-4 self comparison')).toBe('trivial-only');
    expect(problem('REQ-5 existence only')).toBe('trivial-only');
    expect(problem('REQ-6 swallowed')).toBe('swallowed');
    expect(problem('REQ-8 empty inline snapshot')).toBe('trivial-only');
    expect(problem('REQ-9 mock called only')).toBe('trivial-only');
    expect(problem('REQ-13 skipped')).toBe('skipped-in-source');
    expect(tests.find((t) => t.title === 'REQ-3 constant')!.check.problemDetail).toBe('only trivial assertions (compares a constant with a constant)');
  });

  test('REQ-3.1 does not flag real assertions, helpers that assert, or node:assert', () => {
    for (const title of ['REQ-1 real assertion', 'REQ-7 rethrown is fine', 'REQ-10 mock called with', 'REQ-11 helper that asserts', 'REQ-12 node assert', 'REQ-14 calls a call']) {
      expect([title, problem(title)]).toEqual([title, undefined]);
    }
    const real = tests.find((t) => t.title === 'REQ-1 real assertion')!;
    expect(real.check.assertions).toEqual([{ line: 7, text: 'expect(add(1, 2)).toBe(3)' }]);
    expect(real.calls).toContain('add');
  });

  test('REQ-3.1 finds a test from its JUnit name in Vitest and Jest styles', () => {
    expect(findTest(tests, 'login > REQ-2 no assertion')!.startLine).toBe(8);
    expect(findTest(tests, 'login REQ-2 no assertion')!.startLine).toBe(8);
  });

  test('REQ-3.1 flags Python tests by their assert statements', () => {
    const py = `import pytest

def test_REQ_1_real():
    assert add(1, 2) == 3

def test_REQ_1_constant():
    add(1, 2)
    assert True

class TestLogin:
    def test_REQ_1_none(self):
        add(1, 2)

    @pytest.mark.skip(reason="later")
    def test_REQ_1_skipped(self):
        assert add(1, 2) == 3
`;
    const found = analysePyFile(py);
    expect(found.map((t) => [t.title, t.check.problem, t.className])).toEqual([
      ['test_REQ_1_real', undefined, undefined],
      ['test_REQ_1_constant', 'trivial-only', undefined],
      ['test_REQ_1_none', 'no-assertions', 'TestLogin'],
      ['test_REQ_1_skipped', 'skipped-in-source', 'TestLogin'],
    ]);
  });

  // Cases found by external validation (bench/external/README.md).
  test('REQ-3.1 reads tape assertions (t.equal, st.deepEqual, st["throws"]) as real', () => {
    const js = `var test = require('tape');
test('parses', function (t) {
  t.deepEqual(parse(['-x']), { x: true });
  t.end();
});
test('nested', function (t) {
  t.test('inner', function (st) {
    st['throws'](function () { parse(null); }, TypeError);
    st.end();
  });
  t.end();
});
test('nothing', function (t) { parse([]); t.end(); });
`;
    const found = analyseJsFile(js, 'test/parse.js');
    expect(found.map((t) => [t.title, t.check.problem])).toEqual([
      ['parses', undefined],
      ['nested', undefined],
      ['nothing', 'no-assertions'],
    ]);
  });

  test('REQ-3.1 reads Python tests with multi-line signatures, with-assertRaises and asserting helpers', () => {
    const py = `import pytest

def assert_close(a, b):
    assert abs(a - b) < 1

@pytest.mark.parametrize(
    "value, expected",
    [(1, "1")],
)
def test_format(
    value: int, expected: str
) -> None:
    assert fmt(value) == expected

def test_helper():
    assert_close(f(1), 2)

class T(unittest.TestCase):
    def test_raises(self):
        with self.assertRaises(TypeError):
            f(None)

def test_benchmark(benchmark):
    benchmark(f, 1)
`;
    const found = analysePyFile(py);
    expect(found.map((t) => [t.title, t.check.problem])).toEqual([
      ['test_format', undefined],
      ['test_helper', undefined],
      ['test_raises', undefined],
      ['test_benchmark', 'no-assertions'],
    ]);
    expect(found[0]!.startLine).toBe(6);
  });
});
