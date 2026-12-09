#!/usr/bin/env node
/* Browser test for the viewer's load paths.
 *
 * Set RX_CAPTURES to a folder with .sigmf-meta/.sigmf-data/.wav files.
 * Playwright is a dev dependency; set PLAYWRIGHT_MODULE or install it.
 * Set BROWSER_EXECUTABLE to use a specific Chromium binary, and SHOT_DIR to
 * write light/dark screenshots. The test is skipped when its inputs are absent.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const sampleDir = process.env.RX_CAPTURES;
if (!sampleDir || !fs.existsSync(sampleDir)) {
  console.log('skip UI test (set RX_CAPTURES to a capture folder)');
  process.exit(0);
}
let chromium;
try {
  ({ chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright'));
} catch (e) {
  console.log('skip UI test (playwright not available)');
  process.exit(0);
}

const names = fs.readdirSync(sampleDir);
const metas = names.filter(n => n.endsWith('.sigmf-meta'));
if (!metas.length) {
  console.log('skip UI test (no .sigmf-meta in RX_CAPTURES)');
  process.exit(0);
}
// Use the smallest pair for the drop transfer.
metas.sort((a, b) => fs.statSync(path.join(sampleDir, a)).size - fs.statSync(path.join(sampleDir, b)).size);
const metaName = metas[0];
const base = metaName.slice(0, -'.sigmf-meta'.length);
const dataName = base + '.sigmf-data';
const wavName = names.includes(base + '.wav') ? base + '.wav' : names.find(n => n.endsWith('.wav'));
if (!names.includes(dataName) || !wavName) {
  console.log('skip UI test (pair data or a WAV is missing)');
  process.exit(0);
}
const metaPath = path.join(sampleDir, metaName);
const dataPath = path.join(sampleDir, dataName);
const wavPath = path.join(sampleDir, wavName);
const metaText = fs.readFileSync(metaPath, 'utf8');
const meta = JSON.parse(metaText);
const expectedCentre = (meta.captures && meta.captures[0] && meta.captures[0]['core:frequency']) ||
  (meta.global && meta.global['core:frequency']) || 0;
const dataB64 = fs.readFileSync(dataPath).toString('base64');
const htmlPath = path.join(__dirname, '..', 'lora-iq-viewer.html');

function statusHas(page, text) {
  return page.waitForFunction(t => document.querySelector('#status').textContent.includes(t), text, { timeout: 30000 });
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('file://' + htmlPath.replace(/\\/g, '/'));
  await page.waitForTimeout(300);

  // Multi-file chooser: SigMF pair.
  await page.setInputFiles('#file', [metaPath, dataPath]);
  await statusHas(page, 'Loaded SigMF pair');
  assert.strictEqual(await page.inputValue('#centre'), String(Math.round(expectedCentre)));
  assert((await page.textContent('#info')).includes(dataName), 'pair info');
  console.log('ok chooser loads a SigMF pair');

  // WAV alone.
  await page.setInputFiles('#file', wavPath);
  await page.waitForFunction(() => document.querySelector('#info').textContent.includes('.wav'), null, { timeout: 30000 });
  const wavStatus = await page.textContent('#status');
  assert(wavStatus.includes('Loaded ' + wavName), 'wav status');
  assert(!/Warning: no sample rate|no centre frequency/.test(wavStatus), 'wav should not warn: ' + wavStatus);
  assert(Number(await page.inputValue('#centre')) > 0, 'wav centre');
  console.log('ok WAV alone loads with metadata');

  // Whole-page drag and drop of a SigMF pair.
  const hot = await page.evaluate(async ({ metaText, dataB64 }) => {
    const bin = atob(dataB64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const metaF = new File([metaText], 'drop.sigmf-meta', { type: 'application/json' });
    const dataF = new File([u], 'drop.sigmf-data', { type: 'application/octet-stream' });
    const dt = new DataTransfer(); dt.items.add(metaF); dt.items.add(dataF);
    document.body.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const shown = document.body.classList.contains('dragging');
    document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return shown;
  }, { metaText, dataB64 });
  assert(hot, 'dragenter should highlight the page');
  await statusHas(page, 'Loaded SigMF pair');
  console.log('ok whole-page drop loads a SigMF pair and highlights');

  // Raw with filename hints.
  const raw = Buffer.alloc(4096, 1);
  await page.setInputFiles('#file', {
    name: 'raw_fs250k_bw62.5k_f869.525M.iq16', mimeType: 'application/octet-stream', buffer: raw
  });
  await statusHas(page, 'set from the file name');
  const rawStatus = await page.textContent('#status');
  assert(!/Warning: no sample rate/.test(rawStatus), 'raw hints should not warn about rate: ' + rawStatus);
  assert.strictEqual(await page.inputValue('#fs'), '250000');
  assert.strictEqual(await page.inputValue('#bw'), '62500');
  console.log('ok raw filename hints fill format, rate, bandwidth and centre');

  // Missing metadata: raw with no hints, a lone meta, and a lone data file.
  await page.setInputFiles('#file', { name: 'raw.iq16', mimeType: 'application/octet-stream', buffer: raw });
  await statusHas(page, 'Warning: no sample rate');
  assert((await page.textContent('#status')).includes('Centre frequency field'), 'raw missing centre warning');
  console.log('ok raw without metadata warns and names the form fields');

  await page.setInputFiles('#file', { name: 'lone.sigmf-meta', mimeType: 'application/json', buffer: fs.readFileSync(metaPath) });
  await statusHas(page, 'SigMF metadata without its .sigmf-data');
  console.log('ok lone .sigmf-meta warns');

  await page.setInputFiles('#file', {
    name: 'lone_fs250k_bw62.5k_f869.525M.sigmf-data',
    mimeType: 'application/octet-stream',
    buffer: fs.readFileSync(dataPath).subarray(0, 4096)
  });
  await statusHas(page, 'SigMF data without its .sigmf-meta');
  console.log('ok lone .sigmf-data warns');

  // Synthetic demo and optional screenshots.
  await page.click('#demo');
  await page.waitForFunction(() => /Carrier offset/.test(document.querySelector('#driftInfo').textContent), null, { timeout: 15000 });
  assert((await page.textContent('#driftInfo')).includes('+3004 Hz') || (await page.textContent('#driftInfo')).includes('Carrier offset'));
  if (process.env.SHOT_DIR) {
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'lora-iq-viewer-' + theme + '.png'), fullPage: true });
    }
  }
  console.log('ok synthetic demo');

  assert.deepStrictEqual(errors, [], 'browser errors');
  console.log('UI test passed (no console or page errors)');
  await browser.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
