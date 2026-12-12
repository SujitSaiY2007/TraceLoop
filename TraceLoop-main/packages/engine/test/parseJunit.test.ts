import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { JunitError, moduleCandidates, parseJunit } from '../src/index.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/junit/${name}`, import.meta.url), 'utf8');

describe('JUnit parser', () => {
  test('REQ-1.3 records name, file and result from Vitest JUnit XML', () => {
    const tests = parseJunit(fixture('vitest.xml'), 'vitest.xml');
    expect(tests.map((t) => [t.name, t.file, t.outcome])).toEqual([
      ['drift > numbers > REQ-4.3 names the change', 'test/drift.test.ts', 'failed'],
      ['drift > REQ-4.4 skipped', 'test/drift.test.ts', 'skipped'],
      ['drift > REQ-4.5 todo', 'test/drift.test.ts', 'skipped'],
      ['REQ-1.1 top level & "quoted" <name>', 'test/drift.test.ts', 'passed'],
    ]);
    expect(tests[0]!.message).toBe('expected 1 to be 2 // Object.is equality');
    expect(tests[0]!.source).toBe('vitest.xml');
  });

  test('REQ-1.3 records name, file and result from Jest (jest-junit) XML', () => {
    const tests = parseJunit(fixture('jest.xml'));
    expect(tests.map((t) => [t.name, t.file, t.outcome])).toEqual([
      ['Cart REQ_2_1 adds an item', '__tests__/cart.test.js', 'passed'],
      ['Cart stock REQ-2.2 refuses more than the stock', '__tests__/cart.test.js', 'failed'],
      ['Cart REQ-2.3 skipped one', '__tests__/cart.test.js', 'skipped'],
      ['untagged top level', '__tests__/cart.test.js', 'passed'],
    ]);
    expect(tests[1]!.message).toContain('expect(received).toBe(expected)');
  });

  test('REQ-1.3 records name, file and result from pytest XML in both JUnit families', () => {
    const xunit2 = parseJunit(fixture('pytest.xml'));
    expect(xunit2.map((t) => [t.classname, t.name, t.outcome])).toEqual([
      ['tests.test_notes', 'test_REQ_3_1_rejects_long_title', 'passed'],
      ['tests.test_notes.TestSearch', 'test_req_3_2_ignores_case', 'passed'],
      ['tests.test_notes.TestSearch', 'test_REQ_3_3_fails', 'failed'],
      ['tests.test_notes', 'test_REQ_3_7_skipped', 'skipped'],
    ]);
    expect(xunit2[2]!.message).toBe('AssertionError: archived notes missing');
    expect(xunit2[3]!.message).toBe('not built');
    // xunit2 has no file attribute: the dotted class name gives candidate files.
    expect(xunit2[0]!.file).toBeUndefined();
    expect(moduleCandidates('tests.test_notes.TestSearch')).toEqual([
      'tests/test_notes/TestSearch.py',
      'tests/test_notes.py',
      'tests.py',
    ]);

    const xunit1 = parseJunit(fixture('pytest-xunit1.xml'));
    expect(xunit1.map((t) => [t.file, t.line])).toEqual([
      ['tests/test_notes.py', 3],
      ['tests/test_notes.py', 7],
      ['tests/test_notes.py', 10],
      ['tests/test_notes.py', 13], // the decorator line
    ]);
  });

  test('REQ-1.3 gives each test a stable key and reads nested suites', () => {
    const xml = `<testsuites><testsuite name="outer"><testsuite name="src/a.test.ts">
      <testcase classname="src/a.test.ts" name="one" time="0.5"/></testsuite></testsuite></testsuites>`;
    const [only] = parseJunit(xml);
    expect(only).toMatchObject({ key: 'src/a.test.ts::one', file: 'src/a.test.ts', outcome: 'passed', durationMs: 500 });
  });

  test('REQ-1.3 reads node:test XML, which puts test cases straight under testsuites', () => {
    const xml = `<testsuites><testcase name="REQ-5.3 opens evidence" time="0.2" classname="test"/>
      <testcase name="two" classname="test"><failure message="boom"/></testcase></testsuites>`;
    const results = parseJunit(xml);
    expect(results.map((r) => [r.name, r.outcome])).toEqual([['REQ-5.3 opens evidence', 'passed'], ['two', 'failed']]);
  });

  test('REQ-1.3 stops with a clear error on a file that is not JUnit XML', () => {
    expect(() => parseJunit('<html><body>oops</body></html>', 'junit.xml')).toThrow(JunitError);
    expect(() => parseJunit('<html><body>oops</body></html>', 'junit.xml')).toThrow('junit.xml: no <testsuites> or <testsuite> element found');
  });
});
