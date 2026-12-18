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
const NO_CONSTS: ReadonlySet<string> = new Set();

/** A value fixed in the source. Names in `consts` are `const x = <primitive literal>` bindings. */
function isConstant(node: ts.Expression, consts: ReadonlySet<string> = NO_CONSTS): boolean {
  if (
    ts.isLiteralExpression(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(node) && (node.text === 'undefined' || consts.has(node.text)))
  ) {
    return true;
  }
  if (ts.isParenthesizedExpression(node)) return isConstant(node.expression, consts);
  if (ts.isPrefixUnaryExpression(node)) return isConstant(node.operand, consts);
  if (ts.isBinaryExpression(node)) return isConstant(node.left, consts) && isConstant(node.right, consts);
  if (ts.isArrayLiteralExpression(node)) return node.elements.every((e) => ts.isExpression(e) && isConstant(e, consts));
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every((p) => ts.isPropertyAssignment(p) && isConstant(p.initializer, consts));
  }
  return false;
}

function isPrimitiveLiteral(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node)) return isPrimitiveLiteral(node.expression);
  if (ts.isPrefixUnaryExpression(node)) return ts.isNumericLiteral(node.operand);
  return (
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  );
}

/**
 * `const expected = 3` style bindings under `root`. A const holding a primitive
 * can never change, so expect(expected).toBe(3) compares a constant with a
 * constant. Arrays and objects are left out: code under test can change them in place.
 */
function constBindings(root: ts.Node): Set<string> {
  const out = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclarationList(n) && (n.flags & ts.NodeFlags.Const) !== 0) {
      for (const d of n.declarations) if (ts.isIdentifier(d.name) && d.initializer && isPrimitiveLiteral(d.initializer)) out.add(d.name.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return out;
}

interface ExpectChain {
  subject?: ts.Expression;
  matcher: string;
  negated: boolean;
  /** .resolves or .rejects: the assertion is a promise and only counts when awaited. */
  async: boolean;
  args: readonly ts.Expression[];
  /** Expressions inside the assertion whose calls the test makes (the subject and the matcher arguments). */
  inner: readonly ts.Expression[];
}

function isExpectCall(node: ts.Expression): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  return (
    (ts.isIdentifier(callee) && (callee.text === 'expect' || callee.text === 'expectTypeOf')) ||
    (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'expect' && callee.name.text === 'soft')
  );
}

/**
 * The modifiers and root of an assertion chain: expect(x).not.resolves → props
 * ["resolves", "not"], root expect(x). Also finds should-style x.should.equal(y).
 */
function readChainRoot(expr: ts.Expression): { props: string[]; subject?: ts.Expression; rootArgs: readonly ts.Expression[] } | undefined {
  const props: string[] = [];
  let cur: ts.Expression = expr;
  while (ts.isPropertyAccessExpression(cur)) {
    if (cur.name.text === 'should') return { props, subject: cur.expression, rootArgs: [cur.expression] };
    props.push(cur.name.text);
    cur = cur.expression;
  }
  // should(x).equal(y), the function form of should.js.
  if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.expression.text === 'should' && props.length > 0) {
    return { props, subject: cur.arguments[0], rootArgs: cur.arguments };
  }
  if (!isExpectCall(cur)) return undefined;
  return { props, subject: cur.arguments[0], rootArgs: cur.arguments };
}

/** expect(x).not.toBe(y), expect(x).resolves.toEqual(y), expect(x).to.equal(y) (chai), x.should.equal(y). */
function readExpectChain(call: ts.CallExpression): ExpectChain | undefined {
  if (!ts.isPropertyAccessExpression(call.expression)) return undefined;
  const matcher = call.expression.name.text;
  if (matcher === 'should') return undefined;
  const root = readChainRoot(call.expression.expression);
  if (!root) return undefined;
  const { props } = root;
  return {
    ...(root.subject ? { subject: root.subject } : {}),
    matcher,
    negated: props.includes('not'),
    async: props.includes('resolves') || props.includes('rejects'),
    args: call.arguments,
    inner: [...root.rootArgs, ...call.arguments],
  };
}

// chai's property assertions: expect(x).to.be.true, expect(x).to.exist, x.should.be.empty.
const CHAI_TERMINALS = new Set(['true', 'false', 'null', 'undefined', 'ok', 'exist', 'empty', 'NaN', 'finite', 'extensible', 'sealed', 'frozen', 'arguments']);

function readChaiProperty(node: ts.PropertyAccessExpression): ExpectChain | undefined {
  if (!CHAI_TERMINALS.has(node.name.text)) return undefined;
  if (!ts.isExpressionStatement(node.parent)) return undefined;
  const root = readChainRoot(node.expression);
  // A bare expect(x).ok would be a typo for a matcher call, not chai: require a chai word on the way.
  if (!root || (root.props.length === 0 && !ts.isPropertyAccessExpression(node.expression))) return undefined;
  return {
    ...(root.subject ? { subject: root.subject } : {}),
    matcher: node.name.text,
    negated: root.props.includes('not'),
    async: false,
    args: [],
    inner: root.rootArgs,
  };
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
// Comparisons where two equal arguments always pass (assert.notEqual(x, x) always fails, so it is left out).
const EQUALITY_ASSERTS = new Set(['equal', 'equals', 'strictEqual', 'deepEqual', 'deepStrictEqual', 'is', 'same', 'isEqual', 'deepEquals', 'looseEqual', 'deepLooseEqual']);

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

const compact = (n: ts.Node, sf: ts.SourceFile) => n.getText(sf).replace(/\s+/g, '');

/** expect.anything() and expect.any(X) match every value of a kind: they check only that something is there. */
function isAnyMatcher(node: ts.Expression): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'expect' &&
    (node.expression.name.text === 'anything' || node.expression.name.text === 'any')
  );
}

function trivialReason(chain: ExpectChain, sf: ts.SourceFile, consts: ReadonlySet<string>): string | undefined {
  const { subject, matcher, negated, args } = chain;
  if (SNAPSHOT_MATCHERS.has(matcher)) {
    const stored = stringValue(args[args.length - 1]);
    if (matcher === 'toMatchInlineSnapshot' && stored !== undefined && EMPTY_SNAPSHOT.test(stored)) {
      return 'snapshot of an empty value';
    }
    if (subject && isConstant(subject, consts)) return 'snapshot of a constant';
    return undefined;
  }
  if (!subject) return undefined;
  if (isConstant(subject, consts) && args.every((a) => isConstant(a, consts))) return 'compares a constant with a constant';
  if (args.length === 1 && compact(subject, sf) === compact(args[0]!, sf)) return 'compares a value with itself';
  const existence =
    (!negated && (EXISTENCE_MATCHERS.has(matcher) || matcher === 'exist')) ||
    (negated && (NEGATED_EXISTENCE.has(matcher) || matcher === 'null' || matcher === 'undefined'));
  if (existence) return 'only checks that a value exists';
  if (!negated && args.length === 1 && isAnyMatcher(args[0]!) && /^(toEqual|toStrictEqual|toBe|toMatchObject)$/.test(matcher)) {
    return 'only checks that a value exists';
  }
  return undefined;
}

function assertModuleTrivial(call: ts.CallExpression, sf: ts.SourceFile, consts: ReadonlySet<string>): string | undefined {
  const args = call.arguments;
  const first = args[0];
  if (first && args.every((a) => isConstant(a, consts))) return 'compares a constant with a constant';
  const method = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : ts.isIdentifier(call.expression) ? call.expression.text : '';
  if (args.length >= 2 && EQUALITY_ASSERTS.has(method) && compact(args[0]!, sf) === compact(args[1]!, sf)) return 'compares a value with itself';
  return undefined;
}

const FUNCTION_LIKE = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
  ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);
const TIMER_FNS = new Set(['setTimeout', 'setInterval', 'setImmediate', 'nextTick', 'queueMicrotask', 'requestAnimationFrame']);
const FAIL_CALL = /(^|\.)(fail|unreachable)$/;

const skipParens = (n: ts.Node): ts.Node => {
  let p = n.parent;
  while (p && ts.isParenthesizedExpression(p)) p = p.parent;
  return p;
};

/** A promise whose result nobody waits for: a bare `promise.then(...)` statement. */
function isFloating(expr: ts.Node): boolean {
  const p = skipParens(expr);
  return ts.isExpressionStatement(p) || (ts.isVoidExpression(p) && ts.isExpressionStatement(skipParens(p)));
}

interface BodyContext {
  fn: ts.Node;
  sf: ts.SourceFile;
  /** The test takes a done callback or a context: async callbacks may be awaited through it. */
  takesParam: boolean;
  fakeTimers: boolean;
}

interface Placement {
  /** Why the assertion can never fail the test, when it cannot. */
  dead?: string;
  conditional: boolean;
  /** Inside a catch block whose try has no fail()/throw: it only runs when the code throws. */
  catchOnly: boolean;
  swallowed: boolean;
}

function containsFailure(block: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isThrowStatement(n)) found = true;
    else if (ts.isCallExpression(n) && FAIL_CALL.test(n.expression.getText())) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(block);
  return found;
}

function referencedOutside(name: string, decl: ts.Node, scope: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isIdentifier(n) && n.text === name && n !== decl) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(scope);
  return found;
}

/** Where an assertion sits in the test body, and whether it can run at all. */
function placementOf(node: ts.Node, ctx: BodyContext): Placement {
  const out: Placement = { conditional: false, catchOnly: false, swallowed: false };
  let child: ts.Node = node;
  let cur: ts.Node | undefined = node.parent;
  while (cur && cur !== ctx.fn) {
    if (!out.dead && (ts.isBlock(cur) || ts.isSourceFile(cur) || ts.isCaseClause(cur) || ts.isDefaultClause(cur))) {
      const stmts = cur.statements;
      const idx = stmts.indexOf(child as ts.Statement);
      if (idx > 0 && stmts.slice(0, idx).some((s) => ts.isReturnStatement(s) || ts.isThrowStatement(s))) out.dead = 'comes after a return or throw, so it never runs';
    }
    if (ts.isIfStatement(cur) && child !== cur.expression) {
      // if/else with an assertion (or a failure) on both sides checks something either way.
      const other = child === cur.thenStatement ? cur.elseStatement : cur.thenStatement;
      if (!other || !(referencedAssertionIn(other) || containsFailure(other))) out.conditional = true;
    }
    if (ts.isConditionalExpression(cur) && child !== cur.condition) out.conditional = true;
    if (ts.isBinaryExpression(cur) && child === cur.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(cur.operatorToken.kind)) out.conditional = true;
    if ((ts.isForOfStatement(cur) || ts.isForInStatement(cur)) && child === cur.statement && ts.isArrayLiteralExpression(cur.expression) && cur.expression.elements.length === 0) {
      out.dead ??= 'sits in a loop over an empty list, so it never runs';
    }
    if (ts.isTryStatement(cur)) {
      if (child === cur.tryBlock && cur.catchClause && !containsFailure(cur.catchClause.block) && !referencedAssertionIn(cur.catchClause.block)) out.swallowed = true;
      if (child === cur.catchClause && !containsFailure(cur.tryBlock)) out.catchOnly = true;
    }
    if (FUNCTION_LIKE(cur) && !out.dead) {
      const parent = skipParens(cur);
      if (ts.isCallExpression(parent) && parent.arguments.includes(cur as ts.Expression)) {
        const callee = parent.expression;
        const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
        if (TIMER_FNS.has(name) && !ctx.takesParam && !ctx.fakeTimers) out.dead = `runs in a ${name} callback after the test has finished`;
        else if (/^(then|catch|finally)$/.test(name) && ts.isPropertyAccessExpression(callee) && !ctx.takesParam) {
          let top: ts.Node = parent;
          while (ts.isPropertyAccessExpression(top.parent) && ts.isCallExpression(top.parent.parent) && top.parent.parent.expression === top.parent) top = top.parent.parent;
          if (isFloating(top)) out.dead = `sits in a .${name}() callback that the test neither awaits nor returns`;
        } else if (ts.isPropertyAccessExpression(callee) && name === 'forEach' && ts.isArrayLiteralExpression(callee.expression) && callee.expression.elements.length === 0) {
          out.dead = 'sits in a loop over an empty list, so it never runs';
        }
      } else if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
        if (!referencedOutside(parent.name.text, parent.name, ctx.fn)) out.dead = `sits in ${parent.name.text}(), which the test never calls`;
      } else if (ts.isFunctionDeclaration(cur) && cur.name) {
        if (!referencedOutside(cur.name.text, cur.name, ctx.fn)) out.dead = `sits in ${cur.name.text}(), which the test never calls`;
      }
    }
    child = cur;
    cur = cur.parent;
  }
  return out;
}

/** A catch block that asserts on the error (expect(e)...) rethrows a failure the try produced, so it is not swallowing. */
function referencedAssertionIn(block: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n) && /^expect\b|^assert\b/.test(n.expression.getText())) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(block);
  return found;
}

function calledName(call: ts.CallExpression): string | undefined {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return undefined;
}

const FRAMEWORK_MODULES = /^(vitest|@jest\/globals|jest|chai|node:assert|assert|node:test|ava|tape|tap|should|expect|@playwright\/test)(\/|$)/;
const HELPER_NAME = /^(expect|assert|verify|check|should|ensure)[A-Z_]/;

interface Helpers {
  /** Functions in this file whose bodies assert. */
  local: Set<string>;
  /** Imported functions named like assertions (expectValid, assertShape): their bodies are elsewhere. */
  imported: Set<string>;
  namespaces: Set<string>;
}

/** Helpers that assert, anywhere in the file (also inside describe blocks), including helpers that call other helpers. */
function findHelpers(sf: ts.SourceFile): Helpers {
  const bodies = new Map<string, ts.Node>();
  const visit = (n: ts.Node, inTest: boolean) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body && !inTest) bodies.set(n.name.text, n.body);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) && !inTest) {
      bodies.set(n.name.text, n.initializer);
    }
    // Inside a test body only the test itself counts; describe bodies may hold helpers.
    const entersTest = ts.isCallExpression(n) && TEST_FNS.has(calleeChain(n.expression)[0] ?? '');
    ts.forEachChild(n, (c) => visit(c, inTest || entersTest));
  };
  visit(sf, false);
  const local = new Set<string>();
  const asserts = (body: ts.Node): boolean => {
    let found = false;
    const walk = (n: ts.Node) => {
      if (found) return;
      if (ts.isCallExpression(n) && (readExpectChain(n) || isAssertModuleCall(n) || (ts.isIdentifier(n.expression) && local.has(n.expression.text)))) found = true;
      else if (ts.isPropertyAccessExpression(n) && readChaiProperty(n)) found = true;
      else ts.forEachChild(n, walk);
    };
    walk(body);
    return found;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, body] of bodies) {
      if (!local.has(name) && asserts(body)) {
        local.add(name);
        changed = true;
      }
    }
  }
  const imported = new Set<string>();
  const namespaces = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) || FRAMEWORK_MODULES.test(stmt.moduleSpecifier.text)) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name && HELPER_NAME.test(clause.name.text)) imported.add(clause.name.text);
    const nb = clause.namedBindings;
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (HELPER_NAME.test(el.name.text)) imported.add(el.name.text);
    if (nb && ts.isNamespaceImport(nb)) namespaces.add(nb.name.text);
  }
  return { local, imported, namespaces };
}

function helperCall(call: ts.CallExpression, helpers: Helpers): string | undefined {
  const e = call.expression;
  if (ts.isIdentifier(e) && helpers.local.has(e.text)) return `${e.text}(…) (helper that asserts)`;
  if (ts.isIdentifier(e) && helpers.imported.has(e.text)) return `${e.text}(…) (imported assertion helper)`;
  if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && helpers.namespaces.has(e.expression.text) && HELPER_NAME.test(e.name.text)) {
    return `${e.getText()}(…) (imported assertion helper)`;
  }
  return undefined;
}

function analyseJsBody(fn: ts.FunctionLikeDeclaration, sf: ts.SourceFile, helpers: Helpers, fileConsts: ReadonlySet<string>, fakeTimers: boolean): { check: AssertionCheck; calls: string[] } {
  const assertions: AssertionInfo[] = [];
  const calls = new Set<string>();
  const consts = new Set([...fileConsts, ...constBindings(fn)]);
  const ctx: BodyContext = { fn, sf, takesParam: fn.parameters.length > 0, fakeTimers };
  let real = 0;
  let swallowed = 0;
  let mockOnly = 0;
  let conditional = 0;
  let catchOnly = 0;
  let guarded = false;

  const record = (node: ts.Node, text: string, trivial: string | undefined, opts: { mock?: boolean } = {}) => {
    const line = lineOf(sf, node.getStart(sf));
    const endLine = lineOf(sf, node.getEnd());
    const info: AssertionInfo = { line, text };
    if (endLine !== line) info.endLine = endLine;
    const place = placementOf(node, ctx);
    if (trivial) info.trivial = trivial;
    else if (place.dead) info.trivial = place.dead;
    else if (place.swallowed) {
      info.trivial = 'inside a try whose catch swallows the failure';
      swallowed++;
    } else {
      real++;
      if (opts.mock) mockOnly++;
      if (place.conditional) conditional++;
      if (place.catchOnly) catchOnly++;
    }
    assertions.push(info);
  };
  const firstLine = (node: ts.Node) => node.getText(sf).split('\n')[0]!.slice(0, 160);

  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const chai = readChaiProperty(node);
      if (chai) {
        record(node, firstLine(node), trivialReason(chai, sf, consts));
        for (const e of chai.inner) visit(e);
        return;
      }
    }
    if (ts.isCallExpression(node)) {
      const chain = readExpectChain(node);
      const name = calledName(node);
      if (chain) {
        let trivial = trivialReason(chain, sf, consts);
        if (!trivial && chain.async && isFloating(node)) trivial = 'a .resolves or .rejects assertion that is not awaited, so it cannot fail the test';
        record(node, firstLine(node), trivial, { mock: MOCK_ONLY.has(chain.matcher) });
        // Still visit the subject: expect(cart.total()) calls total().
        for (const e of chain.inner) visit(e);
        return;
      }
      if (isAssertModuleCall(node)) {
        record(node, firstLine(node), assertModuleTrivial(node, sf, consts));
      } else if (name && /^(assertions|hasAssertions)$/.test(name) && /^expect\./.test(node.expression.getText(sf))) {
        guarded = true;
      } else {
        const helper = helperCall(node, helpers);
        if (helper) record(node, helper, undefined);
      }
      if (name) calls.add(name);
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) calls.add(node.expression.text);
    ts.forEachChild(node, visit);
  };
  visit(fn);

  const check: AssertionCheck = { analysed: true, language: 'ts', assertions, realCount: real };
  const reasons = () => [...new Set(assertions.map((a) => a.trivial).filter(Boolean))].join('; ');
  if (assertions.length === 0) {
    check.problem = 'no-assertions';
    check.problemDetail = 'the test has no assertions';
  } else if (real === 0 && swallowed > 0) {
    check.problem = 'swallowed';
    check.problemDetail = 'every assertion sits in a try whose catch swallows the failure';
  } else if (real === 0) {
    check.problem = 'trivial-only';
    check.problemDetail = `only trivial assertions (${reasons()})`;
  } else if (real === mockOnly && !guarded) {
    check.problem = 'trivial-only';
    check.problemDetail = 'only checks that a mock was called, never what it was called with or what came back';
  } else if (real === catchOnly && !guarded) {
    check.problem = 'trivial-only';
    check.problemDetail = 'every assertion sits in a catch block, so the test passes when nothing is thrown';
  } else if (real === conditional && !guarded) {
    check.problem = 'trivial-only';
    check.problemDetail = 'every assertion sits inside an if or a conditional, so the test passes when that branch is skipped';
  }
  return { check, calls: [...calls] };
}

/** Every test in a JS or TS file, with its assertion check. */
export function analyseJsFile(source: string, file: string): LocatedTest[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /x$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const helpers = findHelpers(sf);
  const out: LocatedTest[] = [];
  const language = languageOf(file);
  // File-level `const LIMIT = 5`: only top-level statements, so a describe-scoped name cannot leak.
  const fileConsts = new Set<string>();
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt) && (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer && isPrimitiveLiteral(d.initializer)) fileConsts.add(d.name.text);
    }
  }
  const fakeTimers = /useFakeTimers|runAllTimers|advanceTimersByTime/.test(source);

  const visit = (node: ts.Node, suites: string[], suiteSkipped: boolean) => {
    if (ts.isCallExpression(node)) {
      const chain = calleeChain(node.expression);
      const base = chain[0];
      const title = stringValue(node.arguments[0]);
      const fn = node.arguments.find((a): a is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (base && title !== undefined && SUITE_FNS.has(base)) {
        const skipped = suiteSkipped || base.startsWith('x') || chain.some((c) => SKIP_MODIFIERS.has(c));
        if (fn) ts.forEachChild(fn, (child) => visit(child, [...suites, title], skipped));
        return;
      }
      if (base && title !== undefined && TEST_FNS.has(base)) {
        const skipped = suiteSkipped || base.startsWith('x') || chain.some((c) => SKIP_MODIFIERS.has(c)) || !fn;
        const startLine = lineOf(sf, node.getStart(sf));
        const endLine = lineOf(sf, node.getEnd());
        const analysed = fn ? analyseJsBody(fn, sf, helpers, fileConsts, fakeTimers) : undefined;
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

const PY_CONSTANT = /^(True|False|None|-?\d+(\.\d+)?|"[^"]*"|'[^']*')$/;

/** Split "a, f(b, c), d" on its top-level commas. */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** assert (x == 1, "message"): a two-item tuple is always truthy, so the assert never fails. */
function isPyTuple(expr: string): boolean {
  const e = expr.replace(/#.*$/, '').trim();
  if (!e.startsWith('(') || !e.endsWith(')')) return false;
  // The opening bracket must close at the very end.
  let depth = 0;
  for (let i = 0; i < e.length; i++) {
    if (e[i] === '(') depth++;
    else if (e[i] === ')') depth--;
    if (depth === 0 && i < e.length - 1) return false;
  }
  return splitTopLevel(e.slice(1, -1)).filter((x) => x.trim() !== '').length >= 2;
}

/** The last line of a Python statement whose brackets run over several lines. */
function pyStatementEnd(lines: string[], from: number, limit: number): number {
  let depth = 0;
  for (let j = from; j <= limit; j++) {
    for (const ch of lines[j]!.replace(/#.*$/, '').replace(/"[^"]*"|'[^']*'/g, '')) {
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
    }
    if (depth <= 0 && !/\\\s*$/.test(lines[j]!)) return j;
  }
  return from;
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
    const leadOf = (l: string) => /^(\s*)/.exec(l)![1]!.length;
    let bodyIndent = -1;
    for (let j = sigEnd + 1; j <= end; j++) if (lines[j]!.trim() !== '' && !lines[j]!.trim().startsWith('#')) { bodyIndent = leadOf(lines[j]!); break; }
    // Functions defined inside the test: their asserts only run if the test calls them.
    const nested: { name: string; from: number; to: number }[] = [];
    for (let j = sigEnd + 1; j <= end; j++) {
      const d = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/.exec(lines[j]!);
      if (!d || d[1]!.length <= indent) continue;
      let to = j;
      for (let k = j + 1; k <= end; k++) {
        const l = lines[k]!;
        if (l.trim() === '') continue;
        if (leadOf(l) <= d[1]!.length) break;
        to = k;
      }
      nested.push({ name: d[2]!, from: j, to });
    }
    const uncalled = nested.filter((n) => {
      const re = new RegExp(`\\b${n.name}\\b`);
      for (let k = sigEnd + 1; k <= end; k++) if ((k < n.from || k > n.to) && re.test(lines[k]!)) return false;
      return true;
    });
    let returnedAt = -1;
    for (let j = sigEnd + 1; j <= end; j++) {
      const raw = lines[j]!;
      const l = raw.trim();
      if (returnedAt === -1 && leadOf(raw) === bodyIndent && /^(return|raise)\b/.test(l)) {
        returnedAt = j;
        continue;
      }
      for (const m of l.matchAll(/(?:\.|\b)(\w+)\s*\(/g)) calls.add(m[1]!);
      const a = /^assert\s+(.+?)(?:,\s*['"].*)?$/.exec(l);
      const helper = /^(?:\w+\s*=\s*)?(\w+)\s*\(/.exec(l);
      const method =
        /^(?:with\s+)?self\.(assert\w+|fail\w*)\s*\(/.exec(l) ??
        /^(?:with\s+)?pytest\.(raises|warns|approx)\b/.exec(l) ??
        (helper && pyHelpers.has(helper[1]!) ? helper : null);
      if (!a && !method) continue;
      const info: AssertionInfo = { line: j + 1, text: l.slice(0, 160) };
      const last = pyStatementEnd(lines, j, end);
      if (last !== j) info.endLine = last + 1;
      const dead =
        returnedAt !== -1 && leadOf(raw) >= bodyIndent
          ? 'comes after a return or raise, so it never runs'
          : uncalled.find((n) => j > n.from && j <= n.to)
            ? `sits in ${uncalled.find((n) => j > n.from && j <= n.to)!.name}(), which the test never calls`
            : undefined;
      if (a) {
        const expr = a[1]!.trim();
        const whole = l.replace(/^assert\s+/, '');
        const parts = expr.split(/\s*(?:==|!=|is not|is)\s*/);
        if (isPyTuple(whole)) info.trivial = 'asserts a non-empty tuple, which is always true';
        else if (/^(True|1|"[^"]*"|'[^']*'|\d+)$/.test(expr)) info.trivial = 'asserts a constant';
        else if (parts.length === 2 && parts[0] === parts[1]) info.trivial = 'compares a value with itself';
        else if (parts.length === 2 && parts.every((p) => PY_CONSTANT.test(p))) info.trivial = 'compares a constant with a constant';
      } else {
        const m = /^(?:with\s+)?self\.(assert\w+)\s*\((.*)\)\s*(?:#.*)?$/.exec(l);
        if (m) {
          const args = splitTopLevel(m[2]!).map((x) => x.trim()).filter((x) => x !== '' && !/^msg\s*=/.test(x));
          if (args.length > 0 && args.every((x) => PY_CONSTANT.test(x))) info.trivial = 'compares a constant with a constant';
          else if (args.length >= 2 && /^assert(Equal|Equals|Is|ListEqual|DictEqual|TupleEqual|SetEqual|CountEqual|AlmostEqual|SequenceEqual|MultiLineEqual)$/.test(m[1]!) && args[0] === args[1]) {
            info.trivial = 'compares a value with itself';
          }
        }
      }
      if (!info.trivial && dead) info.trivial = dead;
      if (!info.trivial) real++;
      assertions.push(info);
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
