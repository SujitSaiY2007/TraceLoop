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
  const [running, setRunning] = useState(false);
  const [runMessage, setRunMessage] = useState<string>('');

  async function runLiveAnalysis() {
    setRunning(true);
    setRunMessage('Running the TraceLoop engine against the bundled demonstration repository…');
    try {
      const response = await fetch('/api/run', { method: 'POST' });
      const result = await response.json() as { ok: boolean; message?: string; logs?: string };
      if (!response.ok || !result.ok) throw new Error(result.message ?? 'Analysis failed');
      setRunMessage(`Analysis complete.\n${result.logs ?? ''}`);
      const m = await getJson<Manifest>('manifest.json');
      setManifest(m);
      setProjectName(m.projects[0]?.name ?? '');
      setSource('latest');
      setError(null);
    } catch (e) {
      setRunMessage(`Analysis failed: ${(e as Error).message}`);
    } finally {
      setRunning(false);
    }
  }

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

  if (error) return <div className="empty">Could not load the dashboard data ({error}).</div>;
  if (!manifest) return <div className="empty">Loading…</div>;
  if (manifest.projects.length === 0) return <div className="empty">No TraceLoop reports yet. Run the Action once on the default branch.</div>;

  return (
    <div className="wrap">
      <header className="top">
        <h1>
          TraceLoop<small>Promise Map</small>
        </h1>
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
        </div>
        <div className="live-run">
          <button type="button" onClick={runLiveAnalysis} disabled={running}>
            {running ? 'Running TraceLoop…' : '▶ Run Live Analysis'}
          </button>
          <span>Runs the real TraceLoop engine on the built-in demo project.</span>
          {runMessage && <pre className="run-message" role="status">{runMessage}</pre>}
        </div>
      </header>

      {!report ? (
        <div className="empty">No report for this choice yet.</div>
      ) : (
        <>
          <Hero report={report} />
          <div className="layout">
            <section className="card" aria-labelledby="map-title">
              <h2 id="map-title">Promise Map</h2>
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
              {criterion ? <EvidencePanel c={criterion} report={report} /> : <p className="muted">Pick a tile on the Promise Map to open its evidence: tests, results, mutation and drift checks, and AI notes.</p>}
            </aside>
          </div>
          {project && project.history.length > 0 && <History history={project.history} />}
          {bench && <BenchTable bench={bench} />}
          <PromiseTable report={report} onPick={setSelected} />
        </>
      )}
    </div>
  );
}

function Hero({ report }: { report: Report }) {
  const { summary, gate, run } = report;
  return (
    <section className="card hero" aria-label="Summary">
      <div>
        <div className="figure" data-testid="kept">
          {summary.kept} <span>of {summary.total} promises kept</span>
        </div>
        <div className="caption">
          {run.pr !== undefined ? `Pull request #${run.pr}` : run.branch ? `Branch ${run.branch}` : 'Local run'}
          {run.sha ? ` · ${run.sha.slice(0, 7)}` : ''} · {new Date(report.generatedAt).toLocaleString()}
          {report.mutation.available ? ` · mutation score ${report.mutation.score}%` : ' · no mutation evidence'}
        </div>
        {run.pr !== undefined && (
          <div className={`gate ${gate.passed ? 'pass' : 'fail'}`}>
            <span aria-hidden="true">{gate.passed ? '✓' : '✕'}</span>
            {gate.passed ? `Merge check passes · this PR touches ${summary.touched}` : `Merge check fails: ${gate.blocking.map((b) => b.id).join(', ')}`}
          </div>
        )}
      </div>
      <div className="kpis">
        {ORDER.map((s) => (
          <div className="kpi" key={s} title={MEANING[s]}>
            <div className="label">
              <Swatch status={s} />
              {LABEL[s]}
            </div>
            <div className="value">{summary.byStatus[s]}</div>
          </div>
        ))}
      </div>
    </section>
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
                “{s.test}” <span className="muted">({Math.round(s.overlap * 100)}% overlap)</span>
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
        <h2 id="hist-title">Promises kept per run on the default branch</h2>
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
      <h2 id="bench-title">Benchmark against the trap repo</h2>
      <p className="sub">Labels were written before the detectors. {new Date(bench.generatedAt).toLocaleString()}</p>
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
