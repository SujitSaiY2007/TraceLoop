#!/usr/bin/env node

// packages/init/src/cli.ts
import { parseArgs } from "node:util";

// packages/init/src/run.ts
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

// packages/init/src/detect.ts
function parseGitHubRemote(url) {
  if (!url) return void 0;
  const m = url.trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? { owner: m[1], name: m[2] } : void 0;
}
function detectProject(reader, git2 = {}) {
  const pkgText = reader.read("package.json");
  let pkg = {};
  if (pkgText !== void 0) {
    try {
      pkg = JSON.parse(pkgText);
    } catch {
      throw new Error("package.json is not valid JSON");
    }
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const has = (name) => name in deps;
  let packageManager = "npm";
  let hasLockfile = reader.exists("package-lock.json") || reader.exists("npm-shrinkwrap.json");
  if (reader.exists("pnpm-lock.yaml")) [packageManager, hasLockfile] = ["pnpm", true];
  else if (reader.exists("yarn.lock")) [packageManager, hasLockfile] = ["yarn", true];
  else if (reader.exists("bun.lock") || reader.exists("bun.lockb")) [packageManager, hasLockfile] = ["bun", true];
  else if (!hasLockfile && pkg.packageManager) {
    const named = pkg.packageManager.split("@")[0];
    if (named === "pnpm" || named === "yarn" || named === "bun") packageManager = named;
  }
  const yarnBerry = packageManager === "yarn" && (reader.exists(".yarnrc.yml") || /^yarn@[2-9]/.test(pkg.packageManager ?? ""));
  const testScript = pkg.scripts?.test ?? "";
  let runner = "unknown";
  if (has("vitest") || /\bvitest\b/.test(testScript)) runner = "vitest";
  else if (has("jest") || /\bjest\b/.test(testScript)) runner = "jest";
  else if (/\bnode\b.*--test\b/.test(testScript)) runner = "node";
  const typescript = reader.exists("tsconfig.json") || has("typescript");
  const ext = typescript ? "{ts,tsx,js,jsx,mts}" : "{js,jsx,mjs,cjs}";
  let mutate = [];
  for (const dir of ["src", "lib", "app"]) {
    if (reader.exists(dir)) {
      mutate = [`${dir}/**/*.${ext}`, `!${dir}/**/*.{test,spec}.*`, `!${dir}/**/__tests__/**`, `!${dir}/**/*.d.ts`];
      break;
    }
  }
  let node = { version: "22" };
  if (reader.exists(".nvmrc")) node = { file: ".nvmrc" };
  else if (reader.exists(".node-version")) node = { file: ".node-version" };
  else {
    const majors = (pkg.engines?.node ?? "").match(/\d+/g)?.map(Number) ?? [];
    if (majors.length > 0 && Math.max(...majors) > 22) node = { version: String(Math.max(...majors)) };
  }
  const missingDevDeps = [];
  if (runner === "jest" && !has("jest-junit")) missingDevDeps.push("jest-junit");
  if (runner === "vitest" || runner === "jest") {
    if (!has("@stryker-mutator/core")) missingDevDeps.push("@stryker-mutator/core");
    const plugin = `@stryker-mutator/${runner}-runner`;
    if (!has(plugin)) missingDevDeps.push(plugin);
  }
  const repo = parseGitHubRemote(git2.remote);
  return {
    packageManager,
    hasLockfile,
    yarnBerry,
    runner,
    typescript,
    mutate,
    node,
    ...repo ? { repo } : {},
    defaultBranch: git2.defaultBranch || "main",
    hasPackageJson: pkgText !== void 0,
    missingDevDeps
  };
}
function supportsMutation(info) {
  return info.runner === "vitest" || info.runner === "jest";
}

// packages/init/src/plan.ts
var TRACELOOP_REPO = "SujitSaiY2007/TraceLoop";
var JUNIT = "reports/junit.xml";
var MUTATION = "reports/mutation/mutation.json";
function exec(info) {
  return { npm: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx" }[info.packageManager];
}
function installCommand(info) {
  switch (info.packageManager) {
    case "pnpm":
      return info.hasLockfile ? "pnpm install --frozen-lockfile" : "pnpm install";
    case "yarn":
      if (!info.hasLockfile) return "yarn install";
      return info.yarnBerry ? "yarn install --immutable" : "yarn install --frozen-lockfile";
    case "bun":
      return info.hasLockfile ? "bun install --frozen-lockfile" : "bun install";
    default:
      return info.hasLockfile ? "npm ci" : "npm install";
  }
}
function addDevDepsCommand(info, deps) {
  const list = deps.join(" ");
  switch (info.packageManager) {
    case "pnpm":
      return `pnpm add -D ${list}`;
    case "yarn":
      return `yarn add -D ${list}`;
    case "bun":
      return `bun add -d ${list}`;
    default:
      return `npm install --save-dev ${list}`;
  }
}
function testStep(info) {
  const x = exec(info);
  switch (info.runner) {
    case "vitest":
      return { run: `${x} vitest run --reporter=default --reporter=junit --outputFile.junit=${JUNIT}` };
    case "jest":
      return {
        run: `${x} jest --ci --reporters=default --reporters=jest-junit`,
        env: { JEST_JUNIT_OUTPUT_DIR: "reports", JEST_JUNIT_OUTPUT_NAME: "junit.xml", JEST_JUNIT_ADD_FILE_ATTRIBUTE: "true" }
      };
    case "node":
      return { run: `node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=${JUNIT}` };
    default:
      return { run: `${info.packageManager === "npm" ? "npm" : info.packageManager} test   # TODO: make your test runner write JUnit XML to ${JUNIT}` };
  }
}
function setupSteps(info) {
  const lines = [];
  if (info.packageManager === "pnpm") lines.push("      - uses: pnpm/action-setup@v4");
  if (info.packageManager === "bun") lines.push("      - uses: oven-sh/setup-bun@v2");
  lines.push("      - uses: actions/setup-node@v5", "        with:");
  if ("file" in info.node) lines.push(`          node-version-file: ${info.node.file}`);
  else lines.push(`          node-version: ${info.node.version}`);
  if (info.hasLockfile && info.packageManager !== "bun") lines.push(`          cache: ${info.packageManager}`);
  if (info.packageManager === "yarn" && info.yarnBerry) lines.push("      - run: corepack enable");
  lines.push(`      - run: ${installCommand(info)}`);
  return lines.join("\n");
}
function dashboardUrl(info) {
  return info.repo ? `https://${info.repo.owner.toLowerCase()}.github.io/${info.repo.name}/` : void 0;
}
function checkWorkflow(info, opts) {
  const test = testStep(info);
  const mutation = opts.mutation && supportsMutation(info);
  const url = opts.dashboard ? dashboardUrl(info) : void 0;
  const env = test.env ? `
        env:
${Object.entries(test.env).map(([k, v]) => `          ${k}: ${v}`).join("\n")}` : "";
  const mutationStep = mutation ? `
      # Mutation evidence: proves the linked tests catch real bugs, not just run the code.
      - name: Mutation testing (Stryker)
        if: \${{ !cancelled() }}
        run: ${exec(info)} stryker run
        continue-on-error: true
` : "";
  return `name: traceloop
# Added by \`traceloop init\`. On every PR, TraceLoop checks each promise in
# requirements.md against real test results and posts one comment saying which
# promises the PR kept, broke or changed. Docs: https://github.com/${TRACELOOP_REPO}
on:
  pull_request:
  push:
    branches: [${info.defaultBranch}]
  workflow_dispatch: {}

permissions:
  contents: write        # reports on the traceloop-data branch
  pull-requests: write   # the PR comment

concurrency:
  group: traceloop-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  traceloop:
    name: TraceLoop
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0   # full history, so TraceLoop can see what the PR changed
${setupSteps(info)}
      - name: Tests (JUnit report for TraceLoop)
        id: tests
        run: ${test.run}${env}
        continue-on-error: true
${mutationStep}
      - name: TraceLoop
        uses: ${TRACELOOP_REPO}@${opts.ref}
        if: \${{ !cancelled() }}
        with:
          requirements: requirements.md
          junit: ${JUNIT}${mutation ? `
          mutation: ${MUTATION}` : ""}${url ? `
          dashboard-url: ${url}` : ""}
          llm-provider: gemini                          # optional AI explainer, free tier
          llm-api-key: \${{ secrets.GEMINI_API_KEY }}   # no secret = AI step skipped; AI never blocks

      - name: Fail when the tests failed
        if: \${{ steps.tests.outcome == 'failure' }}
        run: exit 1
`;
}
function dashboardWorkflow(info, opts) {
  return `name: traceloop-dashboard
# Added by \`traceloop init\`. Builds the Promise Map from the traceloop-data branch
# after each TraceLoop run on ${info.defaultBranch} and publishes it to GitHub Pages.
# One-time setting: Settings > Pages > Source: GitHub Actions.
on:
  workflow_run:
    workflows: [traceloop]
    types: [completed]
    branches: [${info.defaultBranch}]
  workflow_dispatch: {}

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  promise-map:
    uses: ${TRACELOOP_REPO}/.github/workflows/promise-map.yml@${opts.ref}
    with:
      traceloop-ref: ${opts.ref}
`;
}
function strykerConfig(info) {
  const config = {
    $schema: "./node_modules/@stryker-mutator/core/schema/stryker-schema.json",
    testRunner: info.runner,
    coverageAnalysis: "perTest",
    disableBail: true,
    ...info.mutate.length > 0 ? { mutate: info.mutate } : {},
    reporters: ["json", "clear-text"],
    jsonReporter: { fileName: MUTATION },
    tempDirName: ".stryker-tmp",
    timeoutMS: 1e4
  };
  return `${JSON.stringify(config, null, 2)}
`;
}
function starterRequirements(projectName2) {
  return `# ${projectName2} requirements

TraceLoop reads this file. Give every acceptance criterion an ID, then put that ID
in the name of each test that proves it, for example:

    test('REQ-1.1 adds two numbers', () => { ... })

TraceLoop checks that those tests pass, really assert something and catch
mutants, and warns when a criterion's meaning changes after its tests were written.
EARS style ("WHEN ..., THE SYSTEM SHALL ...") works well.

## REQ-1 Replace this with your first feature
Why: one line on why the feature matters.

- REQ-1.1 WHEN a user does something, THE SYSTEM SHALL respond in a way you can test.
`;
}
function planInit(info, opts, projectName2) {
  const warnings = [];
  const mutation = opts.mutation && supportsMutation(info);
  if (!info.hasPackageJson) warnings.push("No package.json found. TraceLoop init is made for JS/TS projects; check the generated test step.");
  if (info.runner === "unknown") warnings.push(`No Vitest, Jest or node:test found. Edit the test step in .github/workflows/traceloop.yml so it writes JUnit XML to ${JUNIT}.`);
  if (opts.mutation && !supportsMutation(info) && info.runner !== "unknown") warnings.push("Mutation evidence needs Vitest or Jest, so the Stryker step was left out.");
  if (opts.dashboard && !info.repo) warnings.push("No GitHub origin remote found, so the PR comment will not link to the dashboard. Re-run init after adding the remote, or set dashboard-url by hand.");
  const files = [
    { path: ".github/workflows/traceloop.yml", content: checkWorkflow(info, opts) },
    { path: "requirements.md", content: starterRequirements(projectName2) }
  ];
  if (opts.dashboard) files.push({ path: ".github/workflows/traceloop-dashboard.yml", content: dashboardWorkflow(info, opts) });
  if (mutation) files.push({ path: "stryker.config.json", content: strykerConfig(info) });
  const deps = info.missingDevDeps.filter((d) => mutation || !d.startsWith("@stryker-mutator/"));
  const url = opts.dashboard ? dashboardUrl(info) : void 0;
  return {
    files,
    gitignore: ["reports/", ...mutation ? [".stryker-tmp/"] : []],
    ...deps.length > 0 ? { install: addDevDepsCommand(info, deps) } : {},
    ...url ? { dashboardUrl: url } : {},
    warnings
  };
}

// packages/init/src/template.ts
function starterProject(name) {
  const pkg = {
    name,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: {
      test: "vitest run",
      mutation: "stryker run"
    },
    devDependencies: {
      "@stryker-mutator/core": "^10.1.1",
      "@stryker-mutator/vitest-runner": "^10.1.1",
      typescript: "^6.0.3",
      vitest: "^5.1.2"
    }
  };
  return [
    { path: "package.json", content: `${JSON.stringify(pkg, null, 2)}
` },
    {
      path: "tsconfig.json",
      content: `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2023",
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            noEmit: true,
            skipLibCheck: true
          },
          include: ["src", "test"]
        },
        null,
        2
      )}
`
    },
    {
      path: "src/discount.ts",
      content: `/** Price after a percentage discount, in whole cents. Rejects discounts outside 0-100. */
export function applyDiscount(priceCents: number, percent: number): number {
  if (percent < 0 || percent > 100) throw new RangeError('Discount must be between 0 and 100');
  return Math.round(priceCents * (1 - percent / 100));
}
`
    },
    {
      path: "test/discount.test.ts",
      content: `import { expect, test } from 'vitest';
import { applyDiscount } from '../src/discount.js';

test('REQ-1.1 a 10% discount takes 10% off the price', () => {
  expect(applyDiscount(1000, 10)).toBe(900);
  expect(applyDiscount(999, 10)).toBe(899);
});

test('REQ-1.2 a discount above 100% is rejected', () => {
  expect(() => applyDiscount(1000, 101)).toThrow('Discount must be between 0 and 100');
  expect(() => applyDiscount(1000, -1)).toThrow('Discount must be between 0 and 100');
  expect(() => applyDiscount(1000, 100)).not.toThrow();
  expect(() => applyDiscount(1000, 0)).not.toThrow();
});
`
    },
    {
      path: "requirements.md",
      content: `# ${name} requirements

TraceLoop reads this file. Every acceptance criterion has an ID, and each test
that proves a criterion puts that ID in its name (see test/discount.test.ts).

## REQ-1 Discounts
Why: shoppers must always pay the advertised discounted price, never less than zero.

- REQ-1.1 WHEN a discount of N percent is applied, THE SYSTEM SHALL take N percent off the price, rounded to the nearest cent.
- REQ-1.2 WHEN a discount above 100 percent is applied, THE SYSTEM SHALL reject it with the message "Discount must be between 0 and 100".
`
    },
    { path: ".gitignore", content: "node_modules/\nreports/\n.stryker-tmp/\n" },
    {
      path: "README.md",
      content: `# ${name}

Checked by [TraceLoop](https://github.com/SujitSaiY2007/TraceLoop): every promise in
[requirements.md](requirements.md) must be proven by passing tests that really check it.

    npm install
    npm test
`
    }
  ];
}

// packages/init/src/run.ts
function git(args, cwd) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || void 0;
  } catch {
    return void 0;
  }
}
function gitInfo(dir) {
  const remote = git(["remote", "get-url", "origin"], dir);
  let defaultBranch = git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], dir)?.replace(/^origin\//, "");
  if (!defaultBranch) {
    const current = git(["branch", "--show-current"], dir);
    if (current === "master") defaultBranch = current;
  }
  return { ...remote ? { remote } : {}, ...defaultBranch ? { defaultBranch } : {} };
}
function diskReader(dir) {
  return {
    read: (p) => existsSync(join(dir, p)) ? readFileSync(join(dir, p), "utf8") : void 0,
    exists: (p) => existsSync(join(dir, p))
  };
}
var NEVER_OVERWRITE = /* @__PURE__ */ new Set(["requirements.md"]);
function writeFiles(dir, files, opts) {
  const written = [];
  const skipped = [];
  const hasStryker = existsSync(dir) && readdirSync(dir).some((f) => /^stryker\.conf(ig)?\./.test(f));
  for (const file of files) {
    const target = join(dir, file.path);
    const exists = existsSync(target) || file.path === "stryker.config.json" && hasStryker;
    if (exists && (!opts.force || NEVER_OVERWRITE.has(file.path))) {
      skipped.push(file.path);
      continue;
    }
    if (!opts.dryRun) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    written.push(file.path);
  }
  return { written, skipped };
}
function appendGitignore(dir, lines, dryRun) {
  const path = join(dir, ".gitignore");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim().replace(/^\//, "")));
  const missing = lines.filter((l) => !have.has(l) && !have.has(l.replace(/\/$/, "")));
  if (missing.length > 0 && !dryRun) {
    const sep = current === "" || current.endsWith("\n") ? "" : "\n";
    writeFileSync(path, `${current}${sep}# TraceLoop
${missing.join("\n")}
`);
  }
  return missing;
}
function runShell(command, cwd) {
  return spawnSync(command, { cwd, stdio: "inherit", shell: true }).status === 0;
}
function projectName(dir, info) {
  try {
    const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;
    if (name) return name;
  } catch {
  }
  return info.repo?.name ?? basename(dir);
}
function runInit(dirArg, opts, log = console.log) {
  const dir = resolve(dirArg);
  const info = detectProject(diskReader(dir), gitInfo(dir));
  const plan = planInit(info, opts, projectName(dir, info));
  const { written, skipped } = writeFiles(dir, plan.files, opts);
  const ignored = appendGitignore(dir, plan.gitignore, opts.dryRun);
  const verb = opts.dryRun ? "would write" : "wrote";
  log(`TraceLoop init (${info.runner === "unknown" ? "no test runner found" : info.runner}, ${info.packageManager}${info.typescript ? ", TypeScript" : ""})`);
  for (const f of written) log(`  ${verb}   ${f}`);
  for (const f of skipped) log(`  kept    ${f} (already there${NEVER_OVERWRITE.has(f) ? "" : "; --force replaces it"})`);
  if (ignored.length > 0) log(`  ${opts.dryRun ? "would add" : "added"}   ${ignored.join(", ")} to .gitignore`);
  let installed;
  if (plan.install) {
    if (opts.install && !opts.dryRun) {
      log(`  running ${plan.install}`);
      installed = runShell(plan.install, dir);
      if (!installed) log(`  ! install failed. Run it yourself: ${plan.install}`);
    } else {
      log(`  next: ${plan.install}`);
    }
  }
  for (const w of plan.warnings) log(`  ! ${w}`);
  if (!opts.dryRun) {
    log("");
    log("Next steps:");
    log("  1. Put a criterion ID in each test name, e.g. test('REQ-1.1 ...'), and fill in requirements.md.");
    log('  2. git add -A && git commit -m "Add TraceLoop" && git push');
    if (opts.dashboard) {
      const pages = info.repo ? `gh api -X POST repos/${info.repo.owner}/${info.repo.name}/pages -f build_type=workflow` : "";
      log(`  3. Turn on the dashboard once: Settings > Pages > Source: GitHub Actions${pages ? `
     (or: ${pages})` : ""}.`);
      if (plan.dashboardUrl) log(`     Promise Map: ${plan.dashboardUrl}`);
    }
    log(`  ${opts.dashboard ? 4 : 3}. Optional AI explainer: add a free Gemini key (aistudio.google.com) as the repo secret GEMINI_API_KEY.`);
  }
  return { info, plan, written, skipped, installed };
}
function runNew(dirArg, opts, log = console.log) {
  const dir = resolve(dirArg);
  if (existsSync(dir) && readdirSync(dir).some((f) => f !== ".git")) {
    throw new Error(`${dirArg} is not empty. Use \`traceloop init\` inside an existing project instead.`);
  }
  const name = basename(dir).toLowerCase().replace(/[^a-z0-9-_.]/g, "-");
  if (!opts.dryRun) {
    mkdirSync(dir, { recursive: true });
    writeFiles(dir, starterProject(name), { force: false, dryRun: false });
    if (!existsSync(join(dir, ".git"))) git(["init", "-q", "-b", "main"], dir);
    log(`Created ${name} in ${dir}`);
    if (opts.install) {
      log("  running npm install");
      if (!runShell("npm install --no-audit --no-fund", dir)) log("  ! npm install failed. Run it yourself before pushing.");
    }
  }
  return runInit(dir, { ...opts, install: false }, log);
}

// packages/init/src/cli.ts
var HELP = `TraceLoop setup: passing tests aren't proof. TraceLoop is.

Usage:
  traceloop init [dir]      add TraceLoop to an existing JS/TS repo (default: .)
  traceloop new <dir>       create a starter TypeScript project with TraceLoop wired in

What init adds:
  .github/workflows/traceloop.yml            tests -> JUnit, Stryker mutation run, the TraceLoop check
  .github/workflows/traceloop-dashboard.yml  Promise Map on GitHub Pages
  requirements.md                            starter promises (never overwritten)
  stryker.config.json                        mutation evidence (Vitest or Jest)
  devDependencies it needs (jest-junit, Stryker) via your package manager

Options:
  --ref <ref>        TraceLoop version the workflows use (default: main)
  --no-mutation      leave out Stryker
  --no-dashboard     leave out the Pages dashboard workflow
  --no-install       print the install command instead of running it
  --force            replace generated files that already exist (never requirements.md)
  --dry-run          show what would change, write nothing
`;
function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ref: { type: "string", default: "main" },
      "no-mutation": { type: "boolean", default: false },
      "no-dashboard": { type: "boolean", default: false },
      "no-install": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false }
    }
  });
  const [command, dir] = positionals;
  if (values.help || !command || command === "help") {
    process.stdout.write(HELP);
    return;
  }
  const opts = {
    ref: values.ref,
    mutation: !values["no-mutation"],
    dashboard: !values["no-dashboard"],
    install: !values["no-install"],
    force: values.force,
    dryRun: values["dry-run"]
  };
  if (command === "init") runInit(dir ?? ".", opts);
  else if (command === "new") {
    if (!dir) throw new Error("traceloop new needs a folder name, e.g. traceloop new my-app");
    runNew(dir, opts);
  } else throw new Error(`unknown command "${command}". Run traceloop --help.`);
}
try {
  main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`traceloop: ${err.message}
`);
  process.exit(2);
}
