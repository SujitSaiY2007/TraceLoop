// Reads JUnit XML from Vitest, Jest (jest-junit) and pytest into one shape.
//
// Where each runner puts the test file:
//   Vitest  classname = "test/login.test.ts", suite name = the file
//   Jest    file attribute (jest-junit with addFileAttribute), classname = describe path
//   pytest  file attribute with junit_family=xunit1, otherwise classname = "tests.test_notes.TestSearch"

import { XMLParser } from 'fast-xml-parser';
import type { TestOutcome, TestResult } from './types.js';

type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  textNodeName: '#text',
  parseAttributeValue: false,
  trimValues: false,
  htmlEntities: true,
  isArray: (name) => ['testsuite', 'testcase', 'failure', 'error', 'skipped'].includes(name),
});

const PATH_LIKE = /\.(?:[cm]?[jt]sx?|py|go|rb|java|kt|cs)$/i;

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function str(node: XmlNode, key: string): string | undefined {
  const value = node[key];
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined;
}

export function normalisePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function firstLine(node: unknown): string | undefined {
  if (node === undefined || node === null) return undefined;
  if (typeof node === 'string') return node.trim().split('\n')[0];
  const n = node as XmlNode;
  const msg = str(n, 'message') ?? str(n, '#text');
  return msg?.trim().split('\n')[0];
}

export class JunitError extends Error {}

export function parseJunit(xml: string, source = 'junit.xml'): TestResult[] {
  let doc: XmlNode;
  try {
    doc = parser.parse(xml) as XmlNode;
  } catch (err) {
    throw new JunitError(`${source}: not valid XML (${(err as Error).message})`);
  }
  const results: TestResult[] = [];

  const visitSuite = (suite: XmlNode, inheritedFile?: string) => {
    const suiteName = str(suite, 'name');
    const suiteFile = str(suite, 'file') ?? (suiteName && PATH_LIKE.test(suiteName) ? suiteName : undefined) ?? inheritedFile;
    for (const tc of asArray(suite.testcase as XmlNode | XmlNode[])) {
      const name = (str(tc, 'name') ?? '').trim();
      const classname = (str(tc, 'classname') ?? '').trim();
      let file = str(tc, 'file');
      if (!file && PATH_LIKE.test(classname)) file = classname;
      if (!file) file = suiteFile;
      const failures = [...asArray(tc.failure as unknown[]), ...asArray(tc.error as unknown[])];
      const skipped = asArray(tc.skipped as unknown[]);
      let outcome: TestOutcome = 'passed';
      if (failures.length > 0 || tc.failure !== undefined || tc.error !== undefined) outcome = 'failed';
      else if (skipped.length > 0 || tc.skipped !== undefined) outcome = 'skipped';
      const time = Number(str(tc, 'time'));
      const lineAttr = Number(str(tc, 'line'));
      const result: TestResult = {
        key: `${file ? normalisePath(file) : classname}::${name}`,
        name,
        classname,
        outcome,
        source,
      };
      if (file) result.file = normalisePath(file);
      // pytest writes 0-based line numbers; other runners write 1-based ones.
      if (Number.isFinite(lineAttr) && lineAttr >= 0 && str(tc, 'line') !== undefined) {
        result.line = result.file?.endsWith('.py') ? lineAttr + 1 : lineAttr;
      }
      if (Number.isFinite(time)) result.durationMs = Math.round(time * 1000);
      const message = firstLine(failures[0]) ?? (outcome === 'skipped' ? firstLine(skipped[0]) : undefined);
      if (message) result.message = message;
      results.push(result);
    }
    for (const child of asArray(suite.testsuite as XmlNode | XmlNode[])) visitSuite(child, suiteFile);
  };

  const root = (doc.testsuites ?? doc) as XmlNode;
  const suites = asArray(root.testsuite as XmlNode | XmlNode[]);
  if (suites.length === 0 && !doc.testsuites) {
    throw new JunitError(`${source}: no <testsuites> or <testsuite> element found`);
  }
  // Visiting the root also picks up <testcase> elements written straight under
  // <testsuites>, as node:test's junit reporter does.
  visitSuite(root);
  return results;
}

/** Candidate files for a pytest-style dotted class name: tests.test_notes.TestSearch. */
export function moduleCandidates(classname: string): string[] {
  const parts = classname.split('.').filter(Boolean);
  const out: string[] = [];
  for (let n = parts.length; n >= 1; n--) out.push(`${parts.slice(0, n).join('/')}.py`);
  return out;
}
