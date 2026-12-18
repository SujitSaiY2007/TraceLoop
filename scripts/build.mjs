// Bundles the CLI and the Action. TypeScript's own code uses __filename, which ES
// modules lack, so the banner defines it.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const banner = [
  "import { createRequire as __tlCreateRequire } from 'node:module';",
  "import { fileURLToPath as __tlFileURLToPath } from 'node:url';",
  'const require = __tlCreateRequire(import.meta.url);',
  'const __filename = __tlFileURLToPath(import.meta.url);',
  "const __dirname = __tlFileURLToPath(new URL('.', import.meta.url));",
].join('\n');

const targets = {
  engine: { entryPoints: ['packages/engine/src/cli.ts'], outfile: 'packages/engine/dist/cli.js', target: 'node22' },
  init: { entryPoints: ['packages/init/src/cli.ts'], outfile: 'packages/init/dist/traceloop.mjs', target: 'node20', banner: false },
  action: { entryPoints: ['packages/action/src/main.ts'], outfile: 'packages/action/dist/index.js', target: 'node24', minify: true },
};

for (const name of process.argv.slice(2)) {
  const t = targets[name];
  if (!t) throw new Error(`unknown build target ${name}`);
  const { banner: _b, ...opts } = t;
  await build({ ...opts, absWorkingDir: root, bundle: true, platform: 'node', format: 'esm', legalComments: 'none', ...(t.banner === false ? {} : { banner: { js: banner } }), logLevel: 'warning' });
  console.log(`built ${t.outfile}`);
}
