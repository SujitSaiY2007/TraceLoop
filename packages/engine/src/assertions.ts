// The assertion check: does a passing test actually assert anything?
//
// JS and TS tests are read with the TypeScript parser. Python tests are read by
// their assert statements. Anything else is "not analysed", never "good".

import ts from 'typescript';
import type { AssertionCheck, AssertionInfo } from './types.js';

export interface LocatedTest {
  title: string;
  /** Describe titles plus the test title. */
  path: string[];
  startLine: number;
  endLine: number;
  skipped: boolean;
  check: AssertionCheck;
  /** Names of functions and methods the test body calls directly. */
  calls: string[];
}

const TEST_FNS = new Set(['test', 'it', 'xit', 'xtest', 'fit']);
const SUITE_FNS = new Set(['describe', 'suite', 'context', 'xdescribe', 'fdescribe']);
const SKIP_MODIFIERS = new Set(['skip', 'todo', 'fails']);
const EXISTENCE_MATCHERS = new Set(['toBeDefined']);
const NEGATED_EXISTENCE = new Set(['toBeUndefined', 'toBeNull']);
const MOCK_ONLY = new Set(['toHaveBeenCalled', 'toBeCalled', 'toHaveBeenCalledTimes', 'toBeCalledTimes']);
const SNAPSHOT_MATCHERS = new Set(['toMatchInlineSnapshot', 'toMatchSnapshot', 'toThrowErrorMatchingInlineSnapshot']);
const EMPTY_SNAPSHOT = /^\s*(\[\s*\]|\{\s*\}|""|''|undefined|null|)\s*$/;

export function languageOf(file: string): AssertionCheck['language'] {
  if (/\.(?:[cm]?ts|tsx)$/i.test(file)) return 'ts';
  if (/\.(?:[cm]?js|jsx)$/i.test(file)) return 'js';
  if (/\.py$/i.test(file)) return 'py';
  return 'other';
}

function lineOf(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function stringValue(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.getText().slice(1, -1);
  return undefined;
}

/** The function and modifiers of a test or describe call: test.skip.each(...)(...) → ["test", "skip", "each"]. */
function calleeChain(expr: ts.Expression): string[] {
  if (ts.isIdentifier(expr)) return [expr.text];
  if (ts.isPropertyAccessExpression(expr)) return [...calleeChain(expr.expression), expr.name.text];
  if (ts.isCallExpression(expr)) return calleeChain(expr.expression); // test.each([...])("name", fn)
  return [];
}

function isConstant(node: ts.Expression): boolean {
  if (
    ts.isLiteralExpression(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(node) && node.text === 'undefined')
  ) {
    return true;
  }
  if (ts.isParenthesizedExpression(node)) return isConstant(node.expression);
  if (ts.isPrefixUnaryExpression(node)) return isConstant(node.operand);
  if (ts.isBinaryExpression(node)) return isConstant(node.left) && isConstant(node.right);
  if (ts.isArrayLiteralExpression(node)) return node.elements.every((e) => ts.isExpression(e) && isConstant(e));
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every((p) => ts.isPropertyAssignment(p) && isConstant(p.initializer));
  }
  return false;
}

interface ExpectChain {
  root: ts.CallExpression;
  subject?: ts.Expression;
  matcher: string;
  negated: boolean;
  args: readonly ts.Expression[];
}

/** expect(x).not.toBe(y), expect(x).resolves.toEqual(y), expect(x).to.equal(y) (chai). */
function readExpectChain(call: ts.CallExpression): ExpectChain | undefined {
  if (!ts.isPropertyAccessExpression(call.expression)) return undefined;
  const matcher = call.expression.name.text;
  const props: string[] = [];
  let cur: ts.Expression = call.expression.expression;
  while (ts.isPropertyAccessExpression(cur)) {
    props.push(cur.name.text);
    cur = cur.expression;
  }
  if (!ts.isCallExpression(cur)) return undefined;
  const callee = cur.expression;
  const isExpect =
    (ts.isIdentifier(callee) && (callee.text === 'expect' || callee.text === 'expectTypeOf')) ||
    (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'expect' && callee.name.text === 'soft');
  if (!isExpect) return undefined;
  return { root: cur, subject: cur.arguments[0], matcher, negated: props.includes('not'), args: call.arguments };
}

const BARE_ASSERT_FNS = new Set(['assert', 'strictEqual', 'deepStrictEqual', 'deepEqual', 'notStrictEqual', 'notDeepStrictEqual', 'throws', 'rejects', 'doesNotThrow']);
const AVA_ASSERTIONS = new Set(['is', 'not', 'deepEqual', 'notDeepEqual', 'truthy', 'falsy', 'true', 'false', 'throws', 'throwsAsync', 'regex', 'like', 'assert']);
// tape and node-tap, found by external validation on minimist and qs (bench/external).
const TAPE_ASSERTIONS = new Set([
  'equal', 'equals', 'isEqual', 'strictEqual', 'strictEquals', 'deepEqual', 'deepEquals', 'isEquivalent', 'same', 'deepLooseEqual', 'looseEqual',
  'notEqual', 'notEquals', 'notDeepEqual', 'notSame', 'notStrictEqual', 'ok', 'notOk', 'error', 'ifError', 'ifErr', 'throws', 'doesNotThrow',
  'match', 'doesNotMatch', 'rejects', 'doesNotReject', 'has', 'notHas', 'type',
]);
const TEST_CONTEXT_NAMES = new Set(['t', 'st', 'tt', 't2', 'tap']);

/** node:assert (assert(x), assert.equal, strictEqual), ava (t.is) and tape / node-tap (t.equal, st.deepEqual). */
function isAssertModuleCall(call: ts.CallExpression): boolean {
  const e = call.expression;
  if (ts.isIdentifier(e)) return BARE_ASSERT_FNS.has(e.text);
  if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
    if (e.expression.text === 'assert') return true;
    if (TEST_CONTEXT_NAMES.has(e.expression.text)) return AVA_ASSERTIONS.has(e.name.text) || TAPE_ASSERTIONS.has(e.name.text);
  }
  // st['throws'](...), as qs writes it.
  if (ts.isElementAccessExpression(e) && ts.isIdentifier(e.expression) && ts.isStringLiteral(e.argumentExpression)) {
    const method = e.argumentExpression.text;
    if (TEST_CONTEXT_NAMES.has(e.expression.text)) return AVA_ASSERTIONS.has(method) || TAPE_ASSERTIONS.has(method);
    if (e.expression.text === 'assert') return true;
  }
  return false;
}

function trivialReason(chain: ExpectChain, sf: ts.SourceFile): string | undefined {
  const { subject, matcher, negated, args } = chain;
  if (SNAPSHOT_MATCHERS.has(matcher)) {
    const stored = stringValue(args[args.length - 1]);
    if (matcher === 'toMatchInlineSnapshot' && stored !== undefined && EMPTY_SNAPSHOT.test(stored)) {
      return 'snapshot of an empty value';
    }
    if (subject && isConstant(subject)) return 'snapshot of a constant';
    return undefined;
  }
  if (!subject) return undefined;
  if (isConstant(subject) && args.every(isConstant)) return 'compares a constant with a constant';
  if (args.length === 1 && subject.getText(sf).replace(/\s+/g, '') === args[0]!.getText(sf).replace(/\s+/g, '')) {
    return 'compares a value with itself';
  }
  const plainValue = ts.isIdentifier(subject) || ts.isPropertyAccessExpression(subject) || subject.kind === ts.SyntaxKind.ThisKeyword;
  if (plainValue && ((!negated && EXISTENCE_MATCHERS.has(matcher)) || (negated && NEGATED_EXISTENCE.has(matcher)))) {
    return 'only checks that a value exists';
  }
  return undefined;
}

function insideSwallowingTry(node: ts.Node, stop: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent;
  let child: ts.Node = node;
  while (cur && cur !== stop) {
    if (ts.isTryStatement(cur) && child === cur.tryBlock && cur.catchClause) {
      let rethrows = false;
      const visit = (n: ts.Node) => {
        if (ts.isThrowStatement(n)) rethrows = true;
        if (ts.isCallExpression(n)) {
          const t = n.expression.getText();
          if (/(^|\.)fail$|^expect\b|^assert\b/.test(t)) rethrows = true;
        }
        if (!rethrows) ts.forEachChild(n, visit);
      };
      visit(cur.catchClause.block);
      if (!rethrows) return true;
    }
    child = cur;
    cur = cur.parent;
  }
  return false;
}

function calledName(call: ts.CallExpression): string | undefined {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return undefined;
}

/** Functions declared in the file that contain assertions: calling one counts as asserting. */
function assertingHelpers(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const containsAssertion = (body: ts.Node): boolean => {
    let found = false;
    const visit = (n: ts.Node) => {
      if (found) return;
      if (ts.isCallExpression(n) && (readExpectChain(n) || isAssertModuleCall(n))) found = true;
      else ts.forEachChild(n, visit);
    };
    visit(body);
    return found;
  };
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body && containsAssertion(stmt.body)) names.add(stmt.name.text);
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) && containsAssertion(d.initializer)) {
          names.add(d.name.text);
        }
      }
    }
  }
  return names;
}

function analyseJsBody(fn: ts.Node, sf: ts.SourceFile, helpers: Set<string>): { check: AssertionCheck; calls: string[] } {
  const assertions: AssertionInfo[] = [];
  const calls = new Set<string>();
  let real = 0;
  let swallowed = 0;
  let mockOnly = 0;
  let guarded = false;

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const chain = readExpectChain(node);
      const name = calledName(node);
      if (chain) {
        const line = lineOf(sf, node.getStart(sf));
        const info: AssertionInfo = { line, text: node.getText(sf).split('\n')[0]!.slice(0, 160) };
        const trivial = trivialReason(chain, sf);
        if (trivial) info.trivial = trivial;
        else if (insideSwallowingTry(node, fn)) {
          info.trivial = 'inside a try whose catch swallows the failure';
          swallowed++;
        } else {
          real++;
          if (MOCK_ONLY.has(chain.matcher)) mockOnly++;
        }
        assertions.push(info);
        // Still visit the subject: expect(cart.total()) calls total().
        for (const arg of chain.root.arguments) visit(arg);
        for (const arg of chain.args) visit(arg);
        return;
      }
      if (isAssertModuleCall(node)) {
        const line = lineOf(sf, node.getStart(sf));
        const info: AssertionInfo = { line, text: node.getText(sf).split('\n')[0]!.slice(0, 160) };
        const first = node.arguments[0];
        if (first && isConstant(first) && node.arguments.every(isConstant)) info.trivial = 'compares a constant with a constant';
        else if (insideSwallowingTry(node, fn)) {
          info.trivial = 'inside a try whose catch swallows the failure';
          swallowed++;
        } else real++;
        assertions.push(info);
      } else if (name && /^(assertions|hasAssertions)$/.test(name) && /^expect\./.test(node.expression.getText(sf))) {
        guarded = true;
      } else if (name && helpers.has(name) && ts.isIdentifier(node.expression)) {
        assertions.push({ line: lineOf(sf, node.getStart(sf)), text: `${name}(…) (helper that asserts)` });
        real++;
      }
      if (name) calls.add(name);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) calls.add(node.expression.text);
    ts.forEachChild(node, visit);
  };
  visit(fn);

  const check: AssertionCheck = { analysed: true, language: 'ts', assertions, realCount: real };
  if (assertions.length === 0) {
    check.problem = 'no-assertions';
    check.problemDetail = 'the test has no assertions';
  } else if (real === 0 && swallowed > 0) {
    check.problem = 'swallowed';
    check.problemDetail = 'every assertion sits in a try whose catch swallows the failure';
  } else if (real === 0) {
    check.problem = 'trivial-only';
    const reasons = [...new Set(assertions.map((a) => a.trivial).filter(Boolean))];
    check.problemDetail = `only trivial assertions (${reasons.join('; ')})`;
  } else if (real === mockOnly && !guarded) {
    check.problem = 'trivial-only';
    check.problemDetail = 'only checks that a mock was called, never what it was called with or what came back';
  }
  return { check, calls: [...calls] };
}

/** Every test in a JS or TS file, with its assertion check. */
export function analyseJsFile(source: string, file: string): LocatedTest[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /x$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const helpers = assertingHelpers(sf);
  const out: LocatedTest[] = [];
  const language = languageOf(file);

  const visit = (node: ts.Node, suites: string[], suiteSkipped: boolean) => {
    if (ts.isCallExpression(node)) {
      const chain = calleeChain(node.expression);
      const base = chain[0];
      const title = stringValue(node.arguments[0]);
      const fn = node.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (base && title !== undefined && SUITE_FNS.has(base)) {
        const skipped = suiteSkipped || base.startsWith('x') || chain.some((c) => SKIP_MODIFIERS.has(c));
        if (fn) ts.forEachChild(fn, (child) => visit(child, [...suites, title], skipped));
        return;
      }
      if (base && title !== undefined && TEST_FNS.has(base)) {
        const skipped = suiteSkipped || base.startsWith('x') || chain.some((c) => SKIP_MODIFIERS.has(c)) || !fn;
        const startLine = lineOf(sf, node.getStart(sf));
        const endLine = lineOf(sf, node.getEnd());
        const analysed = fn ? analyseJsBody(fn, sf, helpers) : undefined;
        const check: AssertionCheck = analysed?.check ?? { analysed: true, language, assertions: [], realCount: 0, problem: 'no-assertions' };
        check.language = language;
        check.startLine = startLine;
        check.endLine = endLine;
        if (skipped) {
          check.problem = 'skipped-in-source';
          check.problemDetail = 'the test is skipped';
        }
        out.push({ title, path: [...suites, title], startLine, endLine, skipped, check, calls: analysed?.calls ?? [] });
        return;
      }
    }
    ts.forEachChild(node, (child) => visit(child, suites, suiteSkipped));
  };
  visit(sf, [], false);
  return out;
}

/** Non-test functions in the file whose bodies assert, such as assert_equal_datetime(). */
function assertingPyHelpers(lines: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const def = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/.exec(lines[i]!);
    if (!def || def[2]!.startsWith('test')) continue;
    const indent = def[1]!.length;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (l.trim() === '') continue;
      if (/^(\s*)/.exec(l)![1]!.length <= indent && !/^\s*[)\]]/.test(l)) break;
      if (/^\s*assert\s|^\s*(?:with\s+)?(?:self\.assert\w+|pytest\.raises)/.test(l)) {
        out.add(def[2]!);
        break;
      }
    }
  }
  return out;
}

/** Every test function in a Python file (pytest or unittest style). */
export function analysePyFile(source: string): (LocatedTest & { className?: string })[] {
  const lines = source.split(/\r?\n/);
  const pyHelpers = assertingPyHelpers(lines);
  const out: (LocatedTest & { className?: string })[] = [];
  let className: string | undefined;
  let classIndent = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const cls = /^(\s*)class\s+(\w+)/.exec(line);
    if (cls) {
      className = cls[2];
      classIndent = cls[1]!.length;
      continue;
    }
    const def = /^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(/.exec(line);
    if (!def) continue;
    const indent = def[1]!.length;
    if (className && indent <= classIndent) className = undefined;
    let start = i;
    let skipped = false;
    // Decorators, including ones whose arguments run over several lines.
    for (let j = i - 1; j >= 0; j--) {
      const l = lines[j]!;
      if (l.trim() === '') break;
      const lead = /^(\s*)/.exec(l)![1]!.length;
      if (lead === indent && l.trim().startsWith('@')) {
        start = j;
        if (/@(pytest\.mark\.skip|unittest\.skip|pytest\.mark\.xfail)/.test(l)) skipped = true;
        continue;
      }
      if (lead > indent || /^\s*[)\]}]/.test(l)) continue;
      break;
    }
    // The signature may run over several lines: the body starts after the line that closes it.
    let sigEnd = i;
    let depth = 0;
    for (let j = i; j < lines.length; j++) {
      for (const ch of lines[j]!.replace(/#.*$/, '')) {
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') depth--;
      }
      sigEnd = j;
      if (depth <= 0 && /:\s*(#.*)?$/.test(lines[j]!)) break;
    }
    let end = sigEnd;
    for (let j = sigEnd + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (l.trim() === '' || l.trim().startsWith('#')) continue;
      if (/^(\s*)/.exec(l)![1]!.length <= indent) break;
      end = j;
    }
    const assertions: AssertionInfo[] = [];
    let real = 0;
    const calls = new Set<string>();
    for (let j = sigEnd + 1; j <= end; j++) {
      const l = lines[j]!.trim();
      for (const m of l.matchAll(/(?:\.|\b)(\w+)\s*\(/g)) calls.add(m[1]!);
      const a = /^assert\s+(.+?)(?:,\s*['"].*)?$/.exec(l);
      const helper = /^(?:\w+\s*=\s*)?(\w+)\s*\(/.exec(l);
      const method =
        /^(?:with\s+)?self\.(assert\w+|fail\w*)\s*\(/.exec(l) ??
        /^(?:with\s+)?pytest\.(raises|warns|approx)\b/.exec(l) ??
        (helper && pyHelpers.has(helper[1]!) ? helper : null);
      if (a) {
        const expr = a[1]!.trim();
        const info: AssertionInfo = { line: j + 1, text: l.slice(0, 160) };
        const parts = expr.split(/\s*(?:==|!=|is not|is)\s*/);
        if (/^(True|1|"[^"]*"|'[^']*'|\d+)$/.test(expr)) info.trivial = 'asserts a constant';
        else if (parts.length === 2 && parts[0] === parts[1]) info.trivial = 'compares a value with itself';
        else if (parts.length === 2 && parts.every((p) => /^(True|False|None|-?\d+(\.\d+)?|"[^"]*"|'[^']*')$/.test(p))) info.trivial = 'compares a constant with a constant';
        else real++;
        assertions.push(info);
      } else if (method) {
        assertions.push({ line: j + 1, text: l.slice(0, 160) });
        real++;
      }
    }
    const check: AssertionCheck = { analysed: true, language: 'py', assertions, realCount: real, startLine: start + 1, endLine: end + 1 };
    if (skipped) {
      check.problem = 'skipped-in-source';
      check.problemDetail = 'the test is skipped';
    } else if (assertions.length === 0) {
      check.problem = 'no-assertions';
      check.problemDetail = 'the test has no assertions';
    } else if (real === 0) {
      check.problem = 'trivial-only';
      check.problemDetail = `only trivial assertions (${[...new Set(assertions.map((a) => a.trivial))].join('; ')})`;
    }
    const entry: LocatedTest & { className?: string } = { title: def[2]!, path: [def[2]!], startLine: start + 1, endLine: end + 1, skipped, check, calls: [...calls] };
    if (className) entry.className = className;
    out.push(entry);
  }
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Find the test a JUnit entry names among the tests located in its file. */
export function findTest<T extends LocatedTest>(located: T[], junitName: string, junitClass = ''): T | undefined {
  const name = junitName.replace(/\[.*\]$/, ''); // pytest parametrize ids
  const full = norm(name.replace(/ > /g, ' '));
  const exact = located.find((t) => norm(t.path.join(' ')) === full);
  if (exact) return exact;
  const withClass = located.find((t) => norm([junitClass, ...t.path].join(' ')) === norm(`${junitClass} ${name}`) && t.title === name);
  if (withClass) return withClass;
  const byTitle = located.filter((t) => full.endsWith(norm(t.title)));
  if (byTitle.length >= 1) return byTitle.sort((a, b) => b.title.length - a.title.length)[0];
  // Template titles ("adds %s", `adds ${x}`) cannot match exactly: compare the fixed part.
  return located.find((t) => {
    const fixed = norm(t.title.replace(/\$\{[^}]*\}|%[sdifjo#]/g, '')).split(' ').filter(Boolean);
    return fixed.length > 1 && fixed.every((w) => full.includes(w));
  });
}
