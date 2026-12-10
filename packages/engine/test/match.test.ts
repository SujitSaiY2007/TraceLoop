import { describe, expect, test } from 'vitest';
import { matchTests, parseRequirements, type TestResult } from '../src/index.js';

const doc = parseRequirements(`## REQ-4 Drift
- REQ-4.1 WHEN a, THE SYSTEM SHALL b.
- REQ-4.10 WHEN c, THE SYSTEM SHALL d.
- REQ-3.2 WHEN e, THE SYSTEM SHALL f.
`);

const t = (name: string, classname = 'test/x.test.ts'): TestResult => ({ key: `${classname}::${name}`, name, classname, outcome: 'passed', source: 'junit.xml' });

describe('matcher', () => {
  test('REQ-1.4 links a test by the ID in its name or class name, dotted or underscored', () => {
    const tests = [
      t('REQ-4.1 dotted form'),
      t('test_REQ_4_1_underscore_form', 'tests.test_drift'),
      t('test_req_4_1_lower_case_pytest', 'tests.test_drift'),
      t('works', 'tests.test_drift.TestREQ_3_2'),
      t('REQ-4.10 is the tenth criterion'),
      t('test_req_3_2_10_items_runs_on_into_digits', 'tests.test_cart'),
      t('proves REQ-4.1 and REQ-3.2 at once'),
      t('names REQ-9.9 which does not exist'),
      t('untagged'),
    ];
    const m = matchTests(doc, tests);
    expect(m.byCriterion.get('REQ-4.1')!.map((x) => x.name)).toEqual([
      'REQ-4.1 dotted form',
      'test_REQ_4_1_underscore_form',
      'test_req_4_1_lower_case_pytest',
      'proves REQ-4.1 and REQ-3.2 at once',
    ]);
    expect(m.byCriterion.get('REQ-4.10')!.map((x) => x.name)).toEqual(['REQ-4.10 is the tenth criterion']);
    expect(m.byCriterion.get('REQ-3.2')!.map((x) => x.name)).toEqual([
      'works',
      'test_req_3_2_10_items_runs_on_into_digits',
      'proves REQ-4.1 and REQ-3.2 at once',
    ]);
    expect(m.unlinked.map((x) => x.name)).toEqual(['names REQ-9.9 which does not exist', 'untagged']);
    expect(m.unknownIds).toEqual([{ id: 'REQ-9.9', test: 'names REQ-9.9 which does not exist' }]);
  });
});
