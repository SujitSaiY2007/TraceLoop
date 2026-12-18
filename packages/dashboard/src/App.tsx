import { useEffect, useMemo, useRef, useState } from 'react';
import type { CriterionResult, Evidence, Report, Status } from '../../engine/src/types';

interface HistoryEntry {
  file: string;
  generatedAt: string;
  sha?: string;
  branch?: string;
  pr?: number;
  event?: string;
  kept: number;
  total: number;
  gatePassed: boolean;
}
interface ProjectEntry {
  name: string;
  latest: string | null;
  history: HistoryEntry[];
  prs: { pr: number; file: string }[];
  bench: string | null;
}
interface Manifest {
  generatedAt: string;
  projects: ProjectEntry[];
}
interface BenchMetric {
  name: string;
  measuredOn: string;
  target: string;
  value: string;
  pass: boolean;
}
interface Bench {
  generatedAt: string;
  metrics: BenchMetric[];
}

const ORDER: Status[] = ['verified', 'weak', 'reverify', 'failing', 'untested'];
const LABEL: Record<Status, string> = { verified: 'Verified', weak: 'Weak', reverify: 'Re-verify', failing: 'Failing', untested: 'Untested' };
const ICON: Record<Status, string> = { verified: '✓', weak: '!', reverify: '↻', failing: '✕', untested: '–' };
const MEANING: Record<Status, string> = {
  verified: 'every linked test passed and no evidence check found a problem',
  weak: 'tests pass but do not really check the promise',
  reverify: 'the promise changed and its tests were not updated',
  failing: 'a linked test fails',
  untested: 'no test names this promise',
};

const fill = (s: Status) => ({ background: `var(--st-${s})`, color: `var(--on-${s})` });

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`./data/${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()) as T;
}

function StatusBadge({ status }: { status: Status }) {
  return (
    <span className="badge" style={fill(status)}>
      <span aria-hidden="true">{ICON[status]}</span>
      {LABEL[status]}
    </span>
  );
}

function Swatch({ status }: { status: Status }) {
  return (
    <span className="swatch" style={fill(status)} aria-hidden="true">
      {ICON[status]}
    </span>
  );
}

export function App() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>('');
  const [source, setSource] = useState<string>('latest');
  const [report, setReport] = useState<Report | null>(null);
  const [bench, setBench] = useState<Bench | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    getJson<Manifest>('manifest.json')
      .then((m) => {
        setManifest(m);
        const params = new URLSearchParams(location.search);
        setProjectName(params.get('project') ?? m.projects[0]?.name ?? '');
        if (params.get('pr')) setSource(`pr:${params.get('pr')}`);
        if (params.get('promise')) setSelected(params.get('promise'));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const project = manifest?.projects.find((p) => p.name === projectName);

  useEffect(() => {
    if (!project) return;
    const file = source.startsWith('pr:') ? project.prs.find((p) => `pr:${p.pr}` === source)?.file : project.latest;
    if (!file) {
      setReport(null);
      return;
    }
    getJson<Report>(file)
      .then(setReport)
      .catch((e: Error) => setError(e.message));
    if (project.bench) getJson<Bench>(project.bench).then(setBench).catch(() => setBench(null));
    else setBench(null);
  }, [project, source]);

  const criterion = report?.criteria.find((c) => c.id === selected) ?? null;

  if (error) return <Empty>Could not load the dashboard data ({error}).</Empty>;
  if (!manifest) return <Empty>Loading the Promise Map…</Empty>;
  if (manifest.projects.length === 0) return <Empty>No TraceLoop reports yet. Run the Action once on the default branch.</Empty>;

  return (
    <div className="wrap">
      <header className="top">
        <a className="brand" href="./" aria-label="TraceLoop home">
          <img src="./brand/logo-tile.png" alt="" width="40" height="40" />
          <span className="wordmark">
            Trace<span>Loop</span>
          </span>
          <small>Promise Map</small>
        </a>
        <div className="filters">
          <label>
            Project
            <select
              value={projectName}
              onChange={(e) => {
                setProjectName(e.target.value);
                setSource('latest');
                setSelected(null);
              }}
            >
              {manifest.projects.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Report
            <select value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="latest">Default branch (latest)</option>
              {project?.prs.map((p) => (
                <option key={p.pr} value={`pr:${p.pr}`}>
                  Pull request #{p.pr}
                </option>
              ))}
            </select>
          </label>
          <ThemeToggle />
        </div>
      </header>

      {!report ? (
        <Empty>No report for this choice yet.</Empty>
      ) : (
        <>
          <Hero report={report} project={projectName} />
          <Lifecycle report={report} />
          <Kpis report={report} />
          <div className="layout">
            <section className="card" aria-labelledby="map-title">
              <h2 id="map-title">
                <span className="kicker">Promise Map</span>Every promise, proven or flagged
              </h2>
              <p className="sub">Each tile is one acceptance criterion, coloured by what the evidence says. Click a tile to see why.</p>
              <div className="legend">
                {ORDER.map((s) => (
                  <span key={s} title={MEANING[s]}>
                    <Swatch status={s} />
                    {LABEL[s]}
                  </span>
                ))}
                {report.run.pr !== undefined && <span>Dark underline: touched by this PR</span>}
              </div>
              {report.requirements.map((r) => (
                <div className="req" key={r.id}>
                  <h3>
                    <span className="rid">{r.id}</span>
                    {r.title}
                  </h3>
                  <div className="tiles" role="group" aria-label={`${r.id} ${r.title}`}>
                    {r.criteria.map((id) => {
                      const c = report.criteria.find((x) => x.id === id);
                      if (!c) return null;
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`tile${c.touched && report.run.pr !== undefined ? ' touched' : ''}`}
                          data-status={c.status}
                          style={fill(c.status)}
                          aria-pressed={selected === id}
                          aria-label={`${id}: ${LABEL[c.status]}`}
                          title={`${id}: ${c.text}`}
                          onClick={() => setSelected(selected === id ? null : id)}
                        >
                          <span className="tid">{id.replace(/^[A-Z]+-/, '')}</span>
                          <span className="ticon" aria-hidden="true">
                            {ICON[c.status]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
            <aside className="card panel" aria-live="polite" aria-label="Evidence">
              {criterion ? (
                <EvidencePanel c={criterion} report={report} />
              ) : (
                <div className="panel-empty">
                  <img src="./brand/logo-mark.webp" alt="" width="84" height="84" />
                  <strong>Pick a promise to see the proof</strong>
                  <p className="muted">Click any tile on the Promise Map to open its evidence: tests, results, mutation and drift checks, and AI notes.</p>
                </div>
              )}
            </aside>
          </div>
          {project && project.history.length > 0 && <History history={project.history} />}
          {bench && <BenchTable bench={bench} />}
          <PromiseTable report={report} onPick={setSelected} />
        </>
      )}
      <footer className="foot">
        <img src="./brand/logo-tile.png" alt="" width="24" height="24" />
        <span>
          Passing tests aren't proof. <strong>TraceLoop is.</strong>
        </span>
        <a href="https://github.com/SujitSaiY2007/TraceLoop">Source on GitHub</a>
      </footer>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty">
      <img src="./brand/logo-mark.webp" alt="" width="120" height="120" />
      <p>{children}</p>
    </div>
  );
}

type Theme = 'system' | 'light' | 'dark';
const THEME_NEXT: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
function ThemeIcon({ theme }: { theme: Theme }) {
  if (theme === 'light')
    return (
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="3.2" fill="currentColor" />
        <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6 13 13M3 13l1.4-1.4M11.6 4.4 13 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  if (theme === 'dark')
    return (
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path d="M13.5 10.2A6 6 0 0 1 5.8 2.5a6 6 0 1 0 7.7 7.7Z" fill="currentColor" />
      </svg>
    );
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 2a6 6 0 0 1 0 12Z" fill="currentColor" />
    </svg>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => {
    const t = document.documentElement.dataset.theme;
    return t === 'light' || t === 'dark' ? t : 'system';
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
    try {
      if (theme === 'system') localStorage.removeItem('traceloop-theme');
      else localStorage.setItem('traceloop-theme', theme);
    } catch {
      /* storage may be blocked; the choice still applies to this visit */
    }
  }, [theme]);
  const label = theme === 'system' ? 'Theme: follows your system' : `Theme: ${theme}`;
  return (
    <button type="button" className="theme" onClick={() => setTheme(THEME_NEXT[theme])} title={`${label}. Click to change.`} aria-label={`${label}. Click to change.`}>
      <ThemeIcon theme={theme} />
      <span className="theme-name">{theme === 'system' ? 'Auto' : theme === 'light' ? 'Light' : 'Dark'}</span>
    </button>
  );
}

function KeptRing({ kept, total }: { kept: number; total: number }) {
  const r = 54;
  const c = 2 * Math.PI * r;
  const share = total === 0 ? 0 : kept / total;
  return (
    <svg className="ring" viewBox="0 0 132 132" aria-hidden="true">
      <circle className="ring-track" cx="66" cy="66" r={r} />
      <circle className="ring-value" cx="66" cy="66" r={r} strokeDasharray={`${share * c} ${c}`} transform="rotate(-90 66 66)" />
      <text x="66" y="62" textAnchor="middle" className="ring-pct">
        {Math.round(share * 100)}%
      </text>
      <text x="66" y="82" textAnchor="middle" className="ring-sub">
        proven
      </text>
    </svg>
  );
}

function Hero({ report, project }: { report: Report; project: string }) {
  const { summary, gate, run } = report;
  return (
    <section className="hero" aria-label="Summary">
      <div className="hero-copy">
        <span className="eyebrow">
          <span className="dot" aria-hidden="true" />
          {project} · {run.pr !== undefined ? `Pull request #${run.pr}` : run.branch ? `Branch ${run.branch}` : 'Local run'}
        </span>
        <p className="tagline">
          Passing tests aren't proof. <span>TraceLoop is.</span>
        </p>
        <p className="lede">
          Green CI only says your tests ran. TraceLoop checks that each acceptance criterion is really kept: that its tests assert the promise, catch broken code, and still match the words after the requirement changes.
        </p>
        <div className="hero-result">
          <KeptRing kept={summary.kept} total={summary.total} />
          <div>
            <div className="figure" data-testid="kept">
              {summary.kept} <span>of {summary.total} promises kept</span>
            </div>
            <div className="caption">
              {run.sha ? `${run.sha.slice(0, 7)} · ` : ''}
              {new Date(report.generatedAt).toLocaleString()}
              {report.mutation.available ? ` · mutation score ${report.mutation.score}%` : ' · no mutation evidence'}
            </div>
            {run.pr !== undefined && (
              <div className={`gate ${gate.passed ? 'pass' : 'fail'}`}>
                <span aria-hidden="true">{gate.passed ? '✓' : '✕'}</span>
                {gate.passed ? `Merge check passes · this PR touches ${summary.touched}` : `Merge check fails: ${gate.blocking.map((b) => b.id).join(', ')}`}
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <img src="./brand/logo-mark.webp" alt="" width="300" height="300" />
      </div>
    </section>
  );
}

function Lifecycle({ report }: { report: Report }) {
  const { summary, gate, run } = report;
  const s = summary.byStatus;
  const linked = summary.total - s.untested;
  const onPr = run.pr !== undefined;
  const steps: { name: string; value: string; detail: string; ok: boolean }[] = [
    { name: 'Promise written', value: `${summary.total}`, detail: 'acceptance criteria read from requirements.md', ok: summary.total > 0 },
    { name: 'Test linked', value: `${linked} of ${summary.total}`, detail: s.untested ? `${s.untested} still have no test that names them` : 'every criterion is named by a test', ok: s.untested === 0 },
    { name: 'Proof checked', value: `${s.verified} of ${linked}`, detail: s.weak ? `${s.weak} pass but do not really test the promise` : 'assertions and mutants back every linked test', ok: s.weak === 0 && s.failing === 0 },
    {
      name: 'Merge gated',
      value: onPr ? (gate.passed ? 'Passes' : 'Blocked') : 'Every PR',
      detail: onPr ? (gate.passed ? 'nothing this PR touches is broken' : `${gate.blocking.length} touched promise${gate.blocking.length === 1 ? '' : 's'} not proven`) : 'blocks only promises a PR touches, never on AI advice',
      ok: !onPr || gate.passed,
    },
    { name: 'Drift watched', value: `${s.reverify}`, detail: s.reverify ? 'promises changed since their tests were written' : 'no promise changed under its tests', ok: s.reverify === 0 },
  ];
  return (
    <section className="card lifecycle" aria-labelledby="life-title">
      <h2 id="life-title">
        <span className="kicker">Project lifecycle</span>We stand by the project, even when a check gets skipped
      </h2>
      <p className="sub">Deadlines make teams skip reviews. TraceLoop re-proves every promise on every push, from the first requirement to long after the merge.</p>
      <ol className="steps">
        {steps.map((st, i) => (
          <li key={st.name} className={st.ok ? 'ok' : 'warn'}>
            <span className="num" aria-hidden="true">
              {i + 1}
            </span>
            <span className="step-name">{st.name}</span>
            <span className="step-value">
              <span aria-hidden="true">{st.ok ? '✓ ' : '! '}</span>
              {st.value}
            </span>
            <span className="step-detail">{st.detail}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Kpis({ report }: { report: Report }) {
  return (
    <div className="kpis" aria-label="Promises by status">
      {ORDER.map((s) => (
        <div className="kpi" key={s} title={MEANING[s]} style={{ borderTopColor: `var(--st-${s})` }}>
          <div className="label">
            <Swatch status={s} />
            {LABEL[s]}
          </div>
          <div className="value">{report.summary.byStatus[s]}</div>
          <div className="meaning">{MEANING[s]}</div>
        </div>
      ))}
    </div>
  );
}

function evidenceTag(e: Evidence): string {
  if (!e.deterministic) return 'AI · advice';
  if (e.kind.startsWith('mutant') || e.kind === 'stale-code' || e.kind === 'no-mutation-evidence') return 'mutation';
  if (e.kind.startsWith('drift') || e.kind === 'stale-test-line') return 'drift';
  if (e.kind.startsWith('test-')) return 'result';
  return 'assertions';
}

function EvidencePanel({ c, report }: { c: CriterionResult; report: Report }) {
  const ai = c.evidence.find((e) => e.kind === 'ai' && e.data && 'clauses' in e.data);
  const clauses = (ai?.data?.clauses as { clause: string; checked: string; citations: { file: string; line: number }[]; note: string }[] | undefined) ?? [];
  const suggestions = report.suggestions.filter((s) => s.criterion === c.id);
  return (
    <div data-testid="evidence">
      <h2>
        {c.id} <StatusBadge status={c.status} />
      </h2>
      <p className="promise">{c.text}</p>
      {c.blocking && <p className="missed">Blocks the merge: {c.blockReason}</p>}
      <h4>Why</h4>
      <ul>
        {c.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
      {c.drift && c.drift.state === 'changed' && (
        <>
          <h4>Wording changed</h4>
          <p className="diff">
            <del>{c.drift.previousText}</del>
            <br />
            <ins>{c.text}</ins>
          </p>
        </>
      )}
      <h4>Tests ({c.tests.length})</h4>
      {c.tests.length === 0 ? (
        <p className="muted">No test names {c.id}. Put the ID in a test title to link one.</p>
      ) : (
        <ul>
          {c.tests.map((t) => (
            <li key={t.key}>
              <span aria-hidden="true">{t.outcome === 'passed' ? '✓' : t.outcome === 'failed' ? '✕' : '–'}</span> {t.name}
              <div className="mono muted">
                {t.file ?? 'file unknown'}
                {t.startLine ? `:${t.startLine}` : ''} · {t.outcome} · {t.assertions} real assertion{t.assertions === 1 ? '' : 's'}
              </div>
            </li>
          ))}
        </ul>
      )}
      {c.evidence.length > 0 && <h4>Evidence</h4>}
      <div>
        {c.evidence.map((e, i) => (
          <div className={`ev ${e.severity}`} key={i}>
            <span className="tag">{evidenceTag(e)}</span>
            <div>
              <div className="msg">{e.message}</div>
              {e.at && <div className="mono muted">{e.at}</div>}
            </div>
          </div>
        ))}
      </div>
      {clauses.length > 0 && (
        <>
          <h4>AI clause check (advice only, never blocks)</h4>
          <table>
            <thead>
              <tr>
                <th>Clause</th>
                <th>Checked</th>
                <th>Line</th>
              </tr>
            </thead>
            <tbody>
              {clauses.map((cl, i) => (
                <tr key={i}>
                  <td>{cl.clause}</td>
                  <td>{cl.checked}</td>
                  <td className="mono">{cl.citations.map((x) => `${x.file}:${x.line}`).join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {c.code.length > 0 && (
        <>
          <h4>Code its tests run</h4>
          <ul className="mono">
            {c.code.map((r) => (
              <li key={r.file}>
                {r.file}: {r.lines.length} lines ({r.lines[0]}–{r.lines[r.lines.length - 1]})
              </li>
            ))}
          </ul>
        </>
      )}
      {suggestions.length > 0 && (
        <>
          <h4>Untagged tests that may prove it</h4>
          <ul>
            {suggestions.map((s) => (
              <li key={s.test}>
                “{s.test}”{' '}
                <span className="muted">{s.basis === 'literal' ? `(checks code holding ${s.literal})` : `(${Math.round(s.overlap * 100)}% overlap)`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function History({ history }: { history: HistoryEntry[] }) {
  const runs = useMemo(() => history.filter((h) => h.pr === undefined).slice(-60), [history]);
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const ref = useRef<SVGSVGElement>(null);
  if (runs.length === 0) return null;
  const W = 760;
  const H = 200;
  const m = { l: 34, r: 12, t: 12, b: 26 };
  const maxY = Math.max(...runs.map((r) => r.total), 1);
  const x = (i: number) => m.l + (runs.length === 1 ? (W - m.l - m.r) / 2 : (i * (W - m.l - m.r)) / (runs.length - 1));
  const y = (v: number) => m.t + (1 - v / maxY) * (H - m.t - m.b);
  const ticks = [0, Math.round(maxY / 2), maxY];
  const path = runs.map((r, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(r.kept)}`).join(' ');
  const onMove = (ev: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 1; i < runs.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setHover(best);
  };
  const h = hover !== null ? runs[hover]! : null;
  return (
    <section className="card" aria-labelledby="hist-title">
      <div className="row">
        <h2 id="hist-title">
          <span className="kicker">Over time</span>Promises kept per run on the default branch
        </h2>
        <button type="button" className="toggle" onClick={() => setAsTable(!asTable)}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </div>
      <p className="sub">One point per push to the default branch. The climb is the project tracing its own loop.</p>
      {asTable ? (
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>Commit</th>
              <th className="num">Kept</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.file}>
                <td>{new Date(r.generatedAt).toLocaleString()}</td>
                <td className="mono">{r.sha?.slice(0, 7) ?? '—'}</td>
                <td className="num">{r.kept}</td>
                <td className="num">{r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart">
          <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Kept promises over ${runs.length} runs, latest ${runs[runs.length - 1]!.kept} of ${runs[runs.length - 1]!.total}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line className={t === 0 ? 'baseline' : 'gridline'} x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} />
                <text className="tick" x={m.l - 6} y={y(t) + 4} textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            <path className="line" d={path} />
            {h && <line className="cross" x1={x(hover!)} x2={x(hover!)} y1={m.t} y2={H - m.b} />}
            {runs.map((r, i) => (
              <circle key={r.file} className="dot" cx={x(i)} cy={y(r.kept)} r={i === runs.length - 1 || i === hover ? 5 : 4} />
            ))}
            <text className="tick" x={x(runs.length - 1)} y={y(runs[runs.length - 1]!.kept) - 10} textAnchor="end">
              {runs[runs.length - 1]!.kept} of {runs[runs.length - 1]!.total}
            </text>
            <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} fill="transparent" />
          </svg>
          {h && (
            <div className="tooltip" style={{ left: `${(x(hover!) / W) * 100}%`, top: 0, transform: x(hover!) > W * 0.7 ? 'translateX(-105%)' : 'translateX(8px)' }}>
              <strong>
                {h.kept} of {h.total} kept
              </strong>
              <div className="muted">
                {new Date(h.generatedAt).toLocaleString()} · {h.sha?.slice(0, 7) ?? ''}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function BenchTable({ bench }: { bench: Bench }) {
  return (
    <section className="card" aria-labelledby="bench-title">
      <h2 id="bench-title">
        <span className="kicker">Benchmark</span>Can it catch tests that lie?
      </h2>
      <p className="sub">Measured on the trap repo, whose labels were written before the detectors. {new Date(bench.generatedAt).toLocaleString()}</p>
      <table>
        <thead>
          <tr>
            <th>Metric</th>
            <th>Result</th>
            <th>Target</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {bench.metrics.map((mt) => (
            <tr key={mt.name}>
              <td>{mt.name}</td>
              <td>{mt.value}</td>
              <td className="muted">{mt.target}</td>
              <td className={mt.pass ? 'met' : 'missed'}>{mt.pass ? '✓ met' : '✕ missed'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PromiseTable({ report, onPick }: { report: Report; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card" aria-labelledby="table-title">
      <div className="row">
        <h2 id="table-title">All promises as a table</h2>
        <button type="button" className="toggle" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open && (
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>Status</th>
              <th>Promise</th>
              <th className="num">Tests</th>
            </tr>
          </thead>
          <tbody>
            {report.criteria.map((c) => (
              <tr key={c.id}>
                <td>
                  <button type="button" className="toggle" onClick={() => onPick(c.id)}>
                    {c.id}
                  </button>
                </td>
                <td>
                  <StatusBadge status={c.status} />
                </td>
                <td>{c.text}</td>
                <td className="num">{c.tests.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
