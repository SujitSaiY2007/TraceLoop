import http from 'node:http';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dashboard = path.join(root, 'packages/dashboard/dist');
const dataDir = path.join(dashboard, 'data');
const reportDir = path.join(dataDir, 'demo');
const reportFile = path.join(reportDir, 'latest.json');
const manifestFile = path.join(dataDir, 'manifest.json');
const port = Number(process.env.PORT || 10000);
let running = false;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}
function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const append = (chunk) => { output += chunk.toString(); if (output.length > 24000) output = output.slice(-24000); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    const timer = setTimeout(() => child.kill('SIGTERM'), 120000);
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(`${err.message}\n${output}`)); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(output) : reject(new Error(`Process exited ${code}\n${output}`)); });
  });
}
function refreshManifest(report) {
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(reportFile, JSON.stringify(report, null, 2));
  writeFileSync(manifestFile, JSON.stringify({ generatedAt: new Date().toISOString(), projects: [{ name: 'TraceLoop Live Demo', latest: 'demo/latest.json', history: [{ file: 'latest.json', generatedAt: report.generatedAt, kept: report.summary.kept, total: report.summary.total, gatePassed: report.gate.passed }], prs: [], bench: null }] }, null, 2));
}
function staticFile(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = path.resolve(dashboard, `.${requested}`);
  if (!file.startsWith(dashboard + path.sep) || !existsSync(file)) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  const ext = path.extname(file);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
  res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' });
  createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type' }); return res.end(); }
  if (req.method === 'GET' && req.url === '/api/health') return send(res, 200, { ok: true, service: 'TraceLoop Live' });
  if (req.method === 'POST' && req.url === '/api/run') {
    if (running) return send(res, 409, { ok: false, message: 'An analysis is already running. Please wait.' });
    running = true;
    try {
      const vitest = path.join(root, 'node_modules/vitest/vitest.mjs');
      const junit = path.join(root, 'examples/trap-repo/reports/junit.xml');
      const logs = [];
      logs.push('1/2 Running the demo repository test suite…');
      await run(process.execPath, [vitest, 'run', '--reporter=junit', `--outputFile.junit=${junit}`], path.join(root, 'examples/trap-repo'));
      logs.push('Tests completed.');
      logs.push('2/2 Running TraceLoop evidence analysis…');
      await run(process.execPath, [path.join(root, 'packages/engine/dist/cli.js'), 'check', '--requirements', 'examples/trap-repo/requirements.md', '--junit', 'examples/trap-repo/reports/junit.xml', '--root', 'examples/trap-repo', '--json', reportFile], root);
      const report = JSON.parse(readFileSync(reportFile, 'utf8'));
      refreshManifest(report);
      logs.push(`Analysis complete: ${report.summary.kept}/${report.summary.total} promises kept. Merge gate: ${report.gate.passed ? 'PASSED' : 'BLOCKED'}.`);
      return send(res, 200, { ok: true, message: 'Analysis completed', logs: logs.join('\n') });
    } catch (err) {
      return send(res, 500, { ok: false, message: String(err.message || err).slice(-6000) });
    } finally { running = false; }
  }
  if (req.method === 'GET') return staticFile(req, res);
  return send(res, 405, { ok: false, message: 'Method not allowed' });
}).listen(port, '0.0.0.0', () => process.stdout.write(`TraceLoop listening on ${port}\n`));
