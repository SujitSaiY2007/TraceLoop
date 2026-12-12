// External validation of the assertion check: reads real projects' test files
// as data (nothing from them is installed or run) and reports how many tests
// TraceLoop finds, how many it can analyse, and which ones it flags.
//
//   npx tsx bench/external/static-check.ts <name> <dir> [<name> <dir> ...]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { analyseJsFile, analysePyFile, languageOf } from '../../packages/engine/src/index.js';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/(^test_.*\.py$|_test\.py$|\.(test|spec)\.[cm]?[jt]sx?$)/.test(name) || (/[/\\]tests?[/\\]/.test(full) && /\.[cm]?js$/.test(name))) out.push(full);
  }
  return out;
}

const args = process.argv.slice(2);
const results: Record<string, unknown>[] = [];
for (let i = 0; i < args.length; i += 2) {
  const [name, dir] = [args[i]!, args[i + 1]!];
  const files = walk(dir);
  let tests = 0;
  let analysed = 0;
  let withReal = 0;
  const problems: Record<string, number> = {};
  const flagged: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const lang = languageOf(file);
    const located = lang === 'py' ? analysePyFile(text) : analyseJsFile(text, file);
    for (const t of located) {
      tests++;
      if (t.check.analysed) analysed++;
      if (t.check.realCount > 0) withReal++;
      if (t.check.problem) {
        problems[t.check.problem] = (problems[t.check.problem] ?? 0) + 1;
        flagged.push(`${relative(dir, file)}:${t.startLine} ${t.path.join(' > ')}: ${t.check.problem}${t.check.problemDetail ? ` (${t.check.problemDetail})` : ''}`);
      }
    }
  }
  results.push({ name, files: files.length, tests, analysed, withRealAssertions: withReal, problems, flagged });
}
process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
