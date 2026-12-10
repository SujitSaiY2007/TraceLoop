#!/usr/bin/env node
// Builds the dashboard's data folder from a checkout of the traceloop-data branch.
//
//   node scripts/collect-data.mjs --from <data-branch-checkout> --out public/data
//   node scripts/collect-data.mjs --report trap-repo=../../traceloop-report.json --bench trap-repo=bench.json --out public/data
//
// Writes <out>/manifest.json plus a copy of every report the dashboard can open.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    from: { type: 'string' },
    out: { type: 'string', default: 'public/data' },
    report: { type: 'string', multiple: true, default: [] },
    bench: { type: 'string', multiple: true, default: [] },
  },
});

const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const projects = new Map();
const project = (name) => {
  if (!projects.has(name)) projects.set(name, { name, latest: null, history: [], prs: [], bench: null });
  return projects.get(name);
};

if (values.from) {
  const from = resolve(values.from);
  for (const name of readdirSync(from)) {
    const dir = join(from, name);
    if (!statSync(dir).isDirectory() || name.startsWith('.')) continue;
    if (!existsSync(join(dir, 'index.json')) && !existsSync(join(dir, 'latest.json'))) continue;
    const p = project(name);
    cpSync(dir, join(out, name), { recursive: true, filter: (src) => !src.endsWith('ai-cache.json') });
    if (existsSync(join(dir, 'index.json'))) p.history = readJson(join(dir, 'index.json'));
    if (existsSync(join(dir, 'latest.json'))) p.latest = `${name}/latest.json`;
    else if (p.history.length > 0) p.latest = `${name}/${p.history[p.history.length - 1].file}`;
    if (existsSync(join(dir, 'prs'))) {
      p.prs = readdirSync(join(dir, 'prs'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => ({ pr: Number(f.replace('.json', '')), file: `${name}/prs/${f}` }))
        .sort((a, b) => b.pr - a.pr);
    }
    if (existsSync(join(dir, 'bench.json'))) p.bench = `${name}/bench.json`;
  }
}

for (const spec of values.report) {
  const [name, file] = spec.split('=');
  const p = project(name);
  mkdirSync(join(out, name), { recursive: true });
  const report = readJson(file);
  writeFileSync(join(out, name, 'latest.json'), JSON.stringify(report));
  p.latest = `${name}/latest.json`;
  if (p.history.length === 0) {
    p.history = [{ file: 'latest.json', generatedAt: report.generatedAt, kept: report.summary.kept, total: report.summary.total, byStatus: report.summary.byStatus, gatePassed: report.gate.passed }];
  }
}
for (const spec of values.bench) {
  const [name, file] = spec.split('=');
  const p = project(name);
  mkdirSync(join(out, name), { recursive: true });
  cpSync(file, join(out, name, 'bench.json'));
  p.bench = `${name}/bench.json`;
}

const list = [...projects.values()].sort((a, b) => (a.name === 'traceloop' ? -1 : b.name === 'traceloop' ? 1 : a.name.localeCompare(b.name)));
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), projects: list }, null, 2)}\n`);
console.log(`dashboard data: ${list.map((p) => `${p.name} (${p.history.length} runs, ${p.prs.length} PRs)`).join(', ') || 'none'}`);
