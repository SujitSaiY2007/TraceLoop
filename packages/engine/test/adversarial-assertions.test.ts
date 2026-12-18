// Adversarial cases for the assertion check (REQ-3.1). Each case is a test that
// looks like it proves something. The weak ones must be flagged; the controls
// next to them are the same shape done right and must not be.

import { describe, expect, test } from 'vitest';
import { analyseJsFile, analysePyFile } from '../src/index.js';

const js = `import { describe, expect, test, vi } from 'vitest';
import { expectValidCart } from './helpers';
import * as h from './helpers';

const LIMIT = 5;

describe('cart', () => {
  function expectTotal(cart, n) { expect(cart.total()).toBe(n); }
  const checkBoth = (cart) => { expectTotal(cart, 3); };

  // Weak: dead assertions.
  test('W1 assertion after return', () => { const c = cart(); return; expect(c.total()).toBe(3); });
  test('W2 assertion in a function never called', () => { const c = cart(); const verify = () => expect(c.total()).toBe(3); });
  test('W3 assertion in a timer callback', () => { const c = cart(); setTimeout(() => { expect(c.total()).toBe(3); }, 10); });
  test('W4 assertion in a floating then', () => { load().then((c) => { expect(c.total()).toBe(3); }); });
  test('W5 resolves not awaited', () => { expect(load()).resolves.toBe(3); });
  test('W6 loop over an empty list', () => { for (const c of []) { expect(c.total()).toBe(3); } });
  test('W7 forEach over an empty list', () => { [].forEach((c) => expect(c.total()).toBe(3)); });
  // Weak: assertions that cannot fail.
  test('W8 const compared with const', () => { const expected = 3; add(1, 2); expect(expected).toBe(3); });
  test('W9 file const compared with literal', () => { expect(LIMIT).toBe(5); });
  test('W10 existence of a call result', () => { expect(add(1, 2)).toBeDefined(); });
  test('W11 matches anything', () => { expect(add(1, 2)).toEqual(expect.anything()); });
  test('W12 node assert self compare', () => { const t = add(1, 2); assert.strictEqual(t, t); });
  test('W13 only asserts in catch', () => { try { parse('bad'); } catch (e) { expect(e.message).toBe('bad input'); } });
  test('W14 only asserts behind an if', () => { const r = find(1); if (r) { expect(r.name).toBe('a'); } });
  test('W15 chai true on a constant', () => { expect(true).to.be.true; });
  test('W16 only checks a value exists (chai)', () => { expect(add(1, 2)).to.exist; });
  test('W17 should equal itself', () => { const t = add(1, 2); t.should.equal(t); });

  // Controls: the same shapes, done right.
  test('G1 assertion before return', () => { const c = cart(); expect(c.total()).toBe(3); return; });
  test('G2 local function that is called', () => { const c = cart(); const verify = () => expect(c.total()).toBe(3); verify(); });
  test('G3 timer with fake timers is fine elsewhere, done callback here', (done) => { setTimeout(() => { expect(cart().total()).toBe(3); done(); }, 10); });
  test('G4 returned then', () => { return load().then((c) => { expect(c.total()).toBe(3); }); });
  test('G5 awaited resolves', async () => { await expect(load()).resolves.toBe(3); });
  test('G6 loop over real cases', () => { for (const n of [1, 2]) { expect(add(n, 1)).toBe(n + 1); } });
  test('G7 forEach over real cases', () => { [1, 2].forEach((n) => expect(add(n, 1)).toBe(n + 1)); });
  test('G8 const as the expected value', () => { const expected = 3; expect(add(1, 2)).toBe(expected); });
  test('G9 file const as the expected value', () => { expect(cart().limit()).toBe(LIMIT); });
  test('G10 asserts the value itself', () => { expect(add(1, 2)).toBe(3); });
  test('G11 matcher object with a real field', () => { expect(cart()).toMatchObject({ total: 3 }); });
  test('G12 node assert against a literal', () => { assert.strictEqual(add(1, 2), 3); });
  test('G13 catch with a fail in the try', () => { try { parse('bad'); expect.fail('should throw'); } catch (e) { expect(e.message).toBe('bad input'); } });
  test('G14 if and else both assert', () => { const r = find(1); if (r) { expect(r.name).toBe('a'); } else { throw new Error('not found'); } });
  test('G15 chai true on a result', () => { expect(isOpen(cart())).to.be.true; });
  test('G16 chai equal', () => { expect(add(1, 2)).to.equal(3); });
  test('G17 should equal a literal', () => { add(1, 2).should.equal(3); });
  test('G18 helper declared inside describe', () => { expectTotal(cart(), 3); });
  test('G19 helper that calls a helper', () => { checkBoth(cart()); });
  test('G20 imported assertion helper', () => { expectValidCart(cart()); });
  test('G21 namespaced assertion helper', () => { h.expectValidCart(cart()); });
  test('G22 IIFE', () => { (() => { expect(add(1, 2)).toBe(3); })(); });
  test('G23 catch plus expect.assertions', () => { expect.assertions(1); try { parse('bad'); } catch (e) { expect(e.message).toBe('bad input'); } });
  test('G24 multi-line assertion', () => {
    expect(
      add(1, 2),
    ).toBe(3);
  });
});
`;

describe('adversarial: assertion check (JS/TS)', () => {
  const tests = analyseJsFile(js, 'test/cart.test.ts');
  const byPrefix = (p: string) => tests.filter((t) => t.title.startsWith(p));

  test('REQ-3.1 REQ-3.8 every planted weak test is flagged, with a reason', () => {
    const weak = byPrefix('W');
    expect(weak).toHaveLength(17);
    for (const t of weak) expect([t.title, t.check.problem]).toEqual([t.title, 'trivial-only']);
  });

  test('REQ-3.1 no control is flagged', () => {
    const good = byPrefix('G');
    expect(good).toHaveLength(24);
    for (const t of good) expect([t.title, t.check.problem, t.check.problemDetail]).toEqual([t.title, undefined, undefined]);
  });

  test('REQ-3.8 the reasons name what is wrong', () => {
    const detail = (title: string) => tests.find((t) => t.title.startsWith(title))!.check.problemDetail;
    expect(detail('W1 ')).toContain('after a return');
    expect(detail('W2 ')).toContain('verify(), which the test never calls');
    expect(detail('W3 ')).toContain('setTimeout callback');
    expect(detail('W4 ')).toContain('neither awaits nor returns');
    expect(detail('W5 ')).toContain('not awaited');
    expect(detail('W6 ')).toContain('empty list');
    expect(detail('W8 ')).toContain('constant with a constant');
    expect(detail('W13')).toContain('catch block');
    expect(detail('W14')).toContain('inside an if');
  });

  test('REQ-3.6 a multi-line assertion records its last line, for citations', () => {
    const t = tests.find((x) => x.title.startsWith('G24'))!;
    const a = t.check.assertions[0]!;
    expect(a.endLine! - a.line).toBe(2);
  });
});

describe('adversarial: assertion check (Python)', () => {
  const py = `import pytest

def test_W1_tuple_assert():
    assert (add(1, 2) == 4, "sum is wrong")

def test_W2_assert_true_constant(self):
    self.assertTrue(True)

def test_W3_assert_equal_itself(self):
    total = add(1, 2)
    self.assertEqual(total, total)

def test_W4_after_return():
    total = add(1, 2)
    return
    assert total == 3

def test_W5_nested_def_never_called():
    def check():
        assert add(1, 2) == 3

def test_G1_plain_assert():
    assert add(1, 2) == 3

def test_G2_parenthesised_comparison():
    assert (add(1, 2) == 3), "sum is wrong"

def test_G3_assert_equal(self):
    self.assertEqual(add(1, 2), 3)

def test_G4_nested_def_called():
    def check():
        assert add(1, 2) == 3
    check()

def test_G5_multi_line():
    assert add(
        1, 2,
    ) == 3
`;
  const found = analysePyFile(py);

  test('REQ-3.1 REQ-3.8 flags tuple asserts, constant unittest asserts and dead asserts', () => {
    for (const t of found.filter((x) => x.title.includes('_W'))) expect([t.title, t.check.problem]).toEqual([t.title, 'trivial-only']);
    expect(found.filter((x) => x.title.includes('_W'))).toHaveLength(5);
  });

  test('REQ-3.1 leaves the Python controls alone', () => {
    for (const t of found.filter((x) => x.title.includes('_G'))) expect([t.title, t.check.problem]).toEqual([t.title, undefined]);
  });

  test('REQ-3.6 a multi-line Python assert records its last line', () => {
    const a = found.find((x) => x.title === 'test_G5_multi_line')!.check.assertions[0]!;
    expect(a.endLine! - a.line).toBe(2);
  });
});
