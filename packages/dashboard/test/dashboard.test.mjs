// REQ-5.3: the dashboard shows the Promise Map coloured by status and opens a
// criterion's evidence on click. Builds the app with a fixed report, serves the
// build and drives it in Chromium with Playwright.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = 4179;
let server;
let browser;

before(async () => {
  rmSync(join(root, 'public', 'data'), { recursive: true, force: true });
  execFileSync('node', ['scripts/collect-data.mjs', '--report', 'trap-repo=test/fixtures/trap-report.json', '--bench', 'trap-repo=test/fixtures/bench.json', '--out', 'public/data'], { cwd: root, stdio: 'pipe' });
  execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], { cwd: root, stdio: 'pipe' });
  server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'pipe', detached: true });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://localhost:${port}/`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (server) process.kill(-server.pid);
});

test('REQ-5.3 the Promise Map shows every criterion coloured by its status', async () => {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/`);
  await page.waitForSelector('.tile');
  const statuses = await page.$$eval('.tile', (els) => els.map((e) => e.getAttribute('data-status')));
  assert.equal(statuses.length, 23);
  assert.equal(statuses.filter((s) => s === 'weak').length, 9);
  const colours = await page.$$eval('.tile', (els) => [...new Set(els.map((e) => getComputedStyle(e).backgroundColor))]);
  assert.ok(colours.length >= 3, `expected one colour per status shown, got ${colours.join(', ')}`);
  assert.match(await page.textContent('[data-testid="kept"]'), /11\s*of 23 promises kept/);
  await page.close();
});

test('REQ-5.3 clicking a criterion opens its evidence', async () => {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/`);
  await page.click('.tile[aria-label^="REQ-1.3:"]');
  const panel = page.locator('[data-testid="evidence"]');
  await panel.waitFor();
  const text = await panel.textContent();
  assert.match(text, /REQ-1\.3/);
  assert.match(text, /Weak/);
  assert.match(text, /Tests \(1\)/);
  assert.equal(await page.getAttribute('.tile[aria-label^="REQ-1.3:"]', 'aria-pressed'), 'true');
  await page.close();
});

test('the brand hero shows the tagline and the theme toggle switches light and dark', async () => {
  const page = await browser.newPage({ colorScheme: 'light' });
  await page.goto(`http://localhost:${port}/`);
  await page.waitForSelector('.hero');
  assert.match(await page.textContent('.hero .tagline'), /Passing tests aren't proof\.\s*TraceLoop is\./);
  assert.equal(await page.getAttribute('link[rel="icon"]', 'href'), './brand/favicon.png');
  const page1 = await page.evaluate(() => getComputedStyle(document.querySelector('.viz-root')).backgroundColor);
  await page.click('button.theme'); // Auto -> Light
  await page.click('button.theme'); // Light -> Dark
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  const page2 = await page.evaluate(() => getComputedStyle(document.querySelector('.viz-root')).backgroundColor);
  assert.notEqual(page1, page2);
  await page.reload();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark', 'the chosen theme is remembered');
  await page.close();
});
