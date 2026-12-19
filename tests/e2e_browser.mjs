import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const reqPath = new URL(req.url, 'http://127.0.0.1').pathname;
      if (reqPath === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fullPath = path.resolve(ROOT, rel);
      if (!fullPath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const data = await fs.readFile(fullPath);
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  const { server, url } = await startStaticServer();
  const launchOpts = { headless: true };
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    launchOpts.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }

  let browser;
  try {
    browser = await chromium.launch(launchOpts);
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    const failedLocalReqs = [];

    page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('requestfailed', (req) => {
      if (req.url().startsWith(url)) {
        failedLocalReqs.push(`${req.url()} (${req.failure()?.errorText || 'failed'})`);
      }
    });
    page.on('response', (res) => {
      if (res.url().startsWith(url) && res.status() >= 400) {
        failedLocalReqs.push(`${res.url()} (HTTP ${res.status()})`);
      }
    });

    await page.goto(`${url}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30_000 });

    // 1. Verify Plotly CDN & instant plots render
    await page.waitForFunction(
      () =>
        typeof window.Plotly !== 'undefined' &&
        document.querySelector('#plotSingleUV .plot-container') !== null &&
        document.querySelector('#plotSingleConv .plot-container') !== null,
      null,
      { timeout: 30_000 }
    );

    const kpiSingle = (await page.locator('#kpiSingleErr').textContent())?.trim() || '';
    assert.match(kpiSingle, /PTNBW|mrad/, `Expected formatted single-target error, got: ${kpiSingle}`);

    // 2. Wait for initial src/sim-worker.js UV-grid & SNR sweeps to finish
    await page.waitForFunction(
      () => {
        const rsse = document.getElementById('kpiGridRsse')?.textContent?.trim() || '';
        const crlb = document.getElementById('kpiGridCrlb')?.textContent?.trim() || '';
        const hasGrid = document.querySelector('#plotGridRSSE .plot-container') !== null;
        const hasSnr = document.querySelector('#plotSnrPerf .plot-container') !== null;
        return /PTNBW|mrad/.test(rsse) && /PTNBW|mrad/.test(crlb) && hasGrid && hasSnr;
      },
      null,
      { timeout: 60_000 }
    );

    // 3. Drive interactive controls & re-run Web Worker sweep on 1x1 / 15x15 / 10 trials
    await page.selectOption('#presetSelect', '1x1');
    await page.selectOption('#gridNSelect', '15');
    await page.selectOption('#gridMcSelect', '10');
    await page.click('#runSweepsBtn');

    await page.waitForFunction(
      () => {
        const arr = document.getElementById('kpiArray')?.textContent?.trim() || '';
        const wrap = document.getElementById('progressWrap');
        const hidden = wrap ? wrap.classList.contains('hidden') : true;
        return arr.includes('1') && hidden;
      },
      null,
      { timeout: 45_000 }
    );

    // 4. Exercise view toggles & glossary modal
    await page.click('#gridModeBiasVar');
    await page.click('#convScaleLin');
    await page.click('#openGlossaryBtn');
    await page.waitForFunction(
      () => !document.getElementById('glossaryModal')?.classList.contains('hidden'),
      null,
      { timeout: 5_000 }
    );
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      () => document.getElementById('glossaryModal')?.classList.contains('hidden'),
      null,
      { timeout: 5_000 }
    );

    assert.deepEqual(failedLocalReqs, [], `Local asset request failures: ${failedLocalReqs.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);

    console.log('✓ Headless Playwright E2E smoke test passed (index.html + src/app.js + src/sim-worker.js)');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
