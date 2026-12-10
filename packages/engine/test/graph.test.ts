import { describe, expect, test } from 'vitest';
import { readMutation, runCheck } from '../src/index.js';

const REQS = [
  '# Requirements',
  '## REQ-1 Login',
  '- REQ-1.1 WHEN a user fails to sign in 5 times, THE SYSTEM SHALL lock the account.',
  '- REQ-1.2 WHEN a password is shorter than 8 characters, THE SYSTEM SHALL reject it.',
].join('\n');

const JUNIT = `<?xml version="1.0"?>
<testsuites><testsuite name="test/login.test.ts" tests="4">
<testcase classname="test/login.test.ts" name="REQ-1.1 locks after 5 failures" file="test/login.test.ts"/>
<testcase classname="test/login.test.ts" name="REQ-1.2 rejects short passwords" file="test/login.test.ts"/>
<testcase classname="test/login.test.ts" name="a 7 character password is refused" file="test/login.test.ts"/>
<testcase classname="test/login.test.ts" name="the home page renders" file="test/login.test.ts"/>
</testsuite></testsuites>`;

const at = (line: number) => ({ start: { line, column: 1 }, end: { line, column: 20 } });
const MUTATION = JSON.stringify({
  schemaVersion: '1.0',
  files: {
    'src/login.ts': {
      source: 'a\nb\nc\nd\ne\nf\n',
      mutants: [
        { id: '1', mutatorName: 'EqualityOperator', replacement: 'x', status: 'Killed', location: at(2), coveredBy: ['t1'], killedBy: ['t1'] },
        { id: '2', mutatorName: 'EqualityOperator', replacement: 'x', status: 'Killed', location: at(4), coveredBy: ['t1', 't2', 't3'], killedBy: ['t2', 't3'] },
        { id: '3', mutatorName: 'ConditionalExpression', replacement: 'x', status: 'Killed', location: at(5), coveredBy: ['t2', 't3'], killedBy: ['t3'] },
        { id: '4', mutatorName: 'StringLiteral', replacement: 'x', status: 'Killed', location: at(6), coveredBy: ['t4'], killedBy: ['t4'] },
      ],
    },
  },
  testFiles: {
    'test/login.test.ts': {
      tests: [
        { id: 't1', name: 'REQ-1.1 locks after 5 failures' },
        { id: 't2', name: 'REQ-1.2 rejects short passwords' },
        { id: 't3', name: 'a 7 character password is refused' },
        { id: 't4', name: 'the home page renders' },
      ],
    },
  },
});

const readFile = () => undefined;
function check() {
  return runCheck({
    requirements: { path: 'requirements.md', text: REQS },
    junit: [{ path: 'junit.xml', text: JUNIT }],
    readFile,
    mutation: { path: 'mutation.json', text: MUTATION },
  });
}

describe('evidence graph and link suggestions', () => {
  test('REQ-5.1 the report holds the graph of requirements, criteria, tests, code, results and evidence', () => {
    const { graph } = check();
    const types = new Set(graph.nodes.map((n) => n.type));
    expect([...types].sort()).toEqual(['code', 'criterion', 'evidence', 'requirement', 'result', 'test']);
    expect(graph.edges).toContainEqual({ from: 'req:REQ-1', to: 'crit:REQ-1.1', type: 'has' });
    const crit = graph.nodes.find((n) => n.id === 'crit:REQ-1.2')!;
    expect(crit.status).toBeDefined();
    const proved = graph.edges.filter((e) => e.from === 'crit:REQ-1.2' && e.type === 'proved-by');
    expect(proved).toHaveLength(1);
    const ids = new Set(graph.nodes.map((n) => n.id));
    for (const e of graph.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
  });

  test('REQ-5.2 an untagged test that checks a criterion\'s code is suggested for it', () => {
    const { suggestions } = check();
    const forPassword = suggestions.filter((s) => s.test === 'a 7 character password is refused');
    expect(forPassword[0]).toMatchObject({ criterion: 'REQ-1.2' });
    expect(forPassword[0]!.overlap).toBeGreaterThan(0.25);
  });

  test('REQ-5.2 an untagged test that shares no checked code gets no suggestion', () => {
    const { suggestions } = check();
    expect(suggestions.filter((s) => s.test === 'the home page renders')).toEqual([]);
  });

  test('REQ-5.2 without a mutation report there are no suggestions', () => {
    const r = runCheck({ requirements: { path: 'requirements.md', text: REQS }, junit: [{ path: 'junit.xml', text: JUNIT }], readFile });
    expect(r.suggestions).toEqual([]);
    expect(readMutation(MUTATION, []).mutants).toHaveLength(4);
  });
});
