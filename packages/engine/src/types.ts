// TraceLoop's data model. Every module in the engine reads or writes these shapes,
// and report.json (saved on the traceloop-data branch) is a `Report`.

export type Status = 'verified' | 'weak' | 'failing' | 'untested' | 'reverify';

export const STATUSES: readonly Status[] = ['verified', 'weak', 'failing', 'untested', 'reverify'];

export const STATUS_LABEL: Record<Status, string> = {
  verified: 'Verified',
  weak: 'Weak',
  failing: 'Failing',
  untested: 'Untested',
  reverify: 'Re-verify',
};

/** A word or value that carries the meaning of a criterion. Drift compares these. */
export type MeaningKind = 'number' | 'unit' | 'negation' | 'modal' | 'comparator' | 'quoted' | 'condition';

export interface MeaningToken {
  kind: MeaningKind;
  /** Normalised value: digits for numbers, lower case for words, inner text for quotes. */
  value: string;
}

export interface Criterion {
  /** Canonical ID, for example REQ-2.1. */
  id: string;
  /** ID of the requirement that holds it, for example REQ-2. */
  requirementId: string;
  /** The wording after the ID. */
  text: string;
  /** 1-based line in the requirements file. */
  line: number;
  meaning: MeaningToken[];
}

export interface Requirement {
  id: string;
  title: string;
  why?: string;
  line: number;
  criteria: Criterion[];
}

export interface RequirementsDoc {
  file: string;
  requirements: Requirement[];
  criteria: Criterion[];
}

export type TestOutcome = 'passed' | 'failed' | 'skipped';

/** One test case from a JUnit XML file. */
export interface TestResult {
  /** Stable key: file (or class name) plus the full test name. */
  key: string;
  /** Full name as the runner reported it. */
  name: string;
  classname: string;
  /** Repo-relative path of the test file, when it can be known. */
  file?: string;
  line?: number;
  outcome: TestOutcome;
  message?: string;
  durationMs?: number;
  /** The JUnit file it came from. */
  source: string;
}

export interface AssertionInfo {
  line: number;
  text: string;
  /** Why this assertion proves nothing, when it is trivial. */
  trivial?: string;
}

/** What the assertion check found inside one test body. */
export interface AssertionCheck {
  analysed: boolean;
  language: 'ts' | 'js' | 'py' | 'other';
  /** Why the test could not be analysed (file missing, language not supported, body not found). */
  notAnalysedReason?: string;
  startLine?: number;
  endLine?: number;
  assertions: AssertionInfo[];
  /** Real (non-trivial) assertions that always run. */
  realCount: number;
  /** A deterministic problem with the test, if any. */
  problem?: 'no-assertions' | 'trivial-only' | 'swallowed' | 'skipped-in-source';
  problemDetail?: string;
}

export type EvidenceKind =
  | 'test-passed'
  | 'test-failed'
  | 'test-skipped'
  | 'no-assertions'
  | 'trivial-assertions'
  | 'swallowed-assertions'
  | 'not-analysed'
  | 'mutants-killed'
  | 'mutant-survived'
  | 'mutants-unchecked'
  | 'no-mutation-evidence'
  | 'drift'
  | 'stale-test-line'
  | 'drift-cleared'
  | 'stale-code'
  | 'ai';

export interface Evidence {
  kind: EvidenceKind;
  /** problem: lowers the status; info: shown only. */
  severity: 'problem' | 'info';
  message: string;
  /** file:line it points at, when it points at one. */
  at?: string;
  /** False only for AI evidence. AI evidence never blocks. */
  deterministic: boolean;
  data?: Record<string, unknown>;
}

export interface LinkedTest {
  key: string;
  name: string;
  file?: string;
  outcome: TestOutcome;
  startLine?: number;
  endLine?: number;
  assertions: number;
  /** Lines of its real (non-trivial) assertions. The AI citation check uses them. */
  assertionLines?: number[];
}

export interface CodeRange {
  file: string;
  lines: number[];
}

export interface DriftChange {
  kind: MeaningKind | 'wording';
  before?: string;
  after?: string;
  /** Human text, for example "5 → 3" or "added \"not\"". */
  label: string;
}

export interface DriftResult {
  /** 'new' when the criterion did not exist before. */
  state: 'unchanged' | 'harmless' | 'changed' | 'new';
  previousText?: string;
  changes: DriftChange[];
  /** Old values a stale test could still hold, for example "5". */
  oldValues: string[];
  staleLines: { file: string; line: number; text: string; value: string }[];
  cleared: boolean;
  clearedBy?: string[];
}

export interface CriterionResult {
  id: string;
  requirementId: string;
  text: string;
  line: number;
  meaning: MeaningToken[];
  status: Status;
  /** Short reasons for the status, in plain words. */
  reasons: string[];
  tests: LinkedTest[];
  code: CodeRange[];
  evidence: Evidence[];
  drift?: DriftResult;
  touched: boolean;
  touchReasons: string[];
  blocking: boolean;
  blockReason?: string;
}

export interface GraphNode {
  id: string;
  type: 'requirement' | 'criterion' | 'test' | 'code' | 'result' | 'evidence';
  label: string;
  status?: Status;
  data?: Record<string, unknown>;
}

export interface GraphEdge {
  from: string;
  to: string;
  type: 'has' | 'proved-by' | 'runs' | 'result' | 'evidence' | 'suggested';
}

export interface EvidenceGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface LinkSuggestion {
  test: string;
  testFile?: string;
  criterion: string;
  /** Share of the test's covered lines that are the criterion's code lines. */
  overlap: number;
  sharedLines: number;
}

export interface GateResult {
  passed: boolean;
  blocking: { id: string; status: Status; reason: string }[];
  notBlocking: { id: string; status: Status }[];
  blockOnWeak: boolean;
}

export interface MutationSummary {
  available: boolean;
  reason?: string;
  mutants?: number;
  killed?: number;
  survived?: number;
  noCoverage?: number;
  score?: number;
}

export interface AiSummary {
  enabled: boolean;
  reason?: string;
  model?: string;
  answers: number;
  fromCache: number;
  citations: number;
  citationsOk: number;
}

export interface RunInfo {
  repo?: string;
  sha?: string;
  ref?: string;
  branch?: string;
  pr?: number;
  event?: string;
  baseSha?: string;
}

export interface Report {
  schema: 'traceloop/report@1';
  generatedAt: string;
  tool: { name: 'traceloop'; version: string };
  run: RunInfo;
  summary: {
    total: number;
    kept: number;
    byStatus: Record<Status, number>;
    touched: number;
  };
  gate: GateResult;
  mutation: MutationSummary;
  ai: AiSummary;
  requirements: { id: string; title: string; why?: string; criteria: string[] }[];
  criteria: CriterionResult[];
  graph: EvidenceGraph;
  suggestions: LinkSuggestion[];
  unlinkedTests: number;
  warnings: string[];
  durationMs: number;
}
