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
const htmlPath = path.join(__dirname, '..', 'radio', 'lora-iq-viewer.html');

function statusHas(page, text) {
  return page.waitForFunction(t => document.querySelector('#status').textContent.includes(t), text, { timeout: 30000 });
}

async function loadPair(page, dir, metaFileName) {
  const baseName = metaFileName.slice(0, -'.sigmf-meta'.length);
  await page.setInputFiles('#file', [path.join(dir, metaFileName), path.join(dir, baseName + '.sigmf-data')]);
  await statusHas(page, 'Loaded SigMF pair');
}

async function searchRows(page) {
  await page.click('#search');
  await page.waitForFunction(() => document.querySelector('#progress').hidden &&
    document.querySelectorAll('#traceRows tr').length > 0, null, { timeout: 30000 });
  return page.$$eval('#traceRows tr', rows => rows.map((tr, index) => {
    const c = Array.from(tr.children).map(td => td.textContent);
    return { index, time: parseFloat(c[1]), centre: parseFloat(c[2]), bw: parseFloat(c[3]),
             sf: c[4] === '?' ? null : Number(c[4]) };
  }));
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
  await page.evaluate(() => {
    window.__progress = [];
    const box = document.querySelector('#progress');
    new MutationObserver(() => {
      if (!box.hidden) window.__progress.push(document.querySelector('#progressText').textContent);
    }).observe(box, { attributes: true, childList: true, subtree: true, characterData: true });
  });

  // Multi-file chooser: SigMF pair, with progress stages.
  await page.setInputFiles('#file', [metaPath, dataPath]);
  await statusHas(page, 'Loaded SigMF pair');
  const progressSeen = await page.evaluate(() => window.__progress);
  assert(progressSeen.some(t => /Reading/.test(t)), 'progress should show file read: ' + progressSeen);
  assert(progressSeen.some(t => /Building view|Searching traces|Finding packets/.test(t)), 'progress stages: ' + progressSeen);
  assert(await page.evaluate(() => document.querySelector('#progress').hidden), 'progress hidden after load');
  assert.strictEqual(await page.inputValue('#centre'), String(Math.round(expectedCentre)));
  assert((await page.textContent('#info')).includes(dataName), 'pair info');
  console.log('ok chooser loads a SigMF pair');

  // WAV alone.
  await page.setInputFiles('#file', wavPath);
  await page.waitForFunction(() => /Loaded .*\.wav|Could not read/.test(document.querySelector('#status').textContent), null, { timeout: 30000 });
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

  // Search traces bandwidth: ref2 metadata, fd11 measured, rxrep name fallback.
  const ref2Meta = names.find(n => n.startsWith('rfsw-ref2') && n.endsWith('.sigmf-meta'));
  const fd11Meta = names.find(n => n.startsWith('rfsw-fd11') && n.endsWith('.sigmf-meta'));
  if (ref2Meta && fd11Meta) {
    await page.evaluate(() => { window.__progress = []; });
    await loadPair(page, sampleDir, ref2Meta);
    let rows = await searchRows(page);
    let hit = rows.find(r => Math.abs(r.bw - 62.5) < 5 && Math.abs(r.centre - 93) < 10 && r.sf === 8);
    assert(hit, 'ref2 row: ' + JSON.stringify(rows));
    await page.click('#traceRows tr:nth-child(' + (hit.index + 1) + ')');
    await statusHas(page, 'bandwidth 62.5 kHz');
    let traceStatus = await page.textContent('#status');
    assert(/bandwidth 62\.5 kHz \((metadata|measured)\)/.test(traceStatus), traceStatus);
    assert(/centre \+93\.0 kHz/.test(traceStatus), traceStatus);
    assert.strictEqual(await page.inputValue('#bw'), '62500');
    assert.strictEqual(await page.inputValue('#sf'), '8');
    console.log('ok Search traces finds ref2 at 62.5 kHz / +93 kHz / SF8');
    const searchProgress = await page.evaluate(() => window.__progress);
    assert(searchProgress.some(t => /Searching traces/.test(t)), 'search progress: ' + searchProgress);

    await loadPair(page, sampleDir, fd11Meta);
    rows = await searchRows(page);
    assert(rows.some(r => Math.abs(r.bw - 250) < 5), 'fd11 250 kHz row: ' + JSON.stringify(rows));
    console.log('ok Search traces reads fd11 at 250 kHz');

    await loadPair(page, sampleDir, metaName);
    rows = await searchRows(page);
    assert(rows.some(r => Math.abs(r.bw - 250) < 5), 'rxrep 250 kHz row: ' + JSON.stringify(rows));
    hit = rows.find(r => Math.abs(r.bw - 250) < 5);
    await page.click('#traceRows tr:nth-child(' + (hit.index + 1) + ')');
    await statusHas(page, 'bandwidth 250.0 kHz');
    traceStatus = await page.textContent('#status');
    assert(/bandwidth 250\.0 kHz \(file name\)/.test(traceStatus), traceStatus);
    console.log('ok Search traces reads the weak rxrep burst at 250 kHz from the name');
  }

  // Find packets must land on the clean 6.22 s packet, and the drift panel
  // must align it to the carrier and show the common-crystal residual.
  const b21bMeta = names.find(n => n.startsWith('bench-b21b') && n.endsWith('.sigmf-meta'));
  if (b21bMeta) {
    await loadPair(page, sampleDir, b21bMeta);
    await page.waitForFunction(() => document.querySelectorAll('#packets option').length > 1, null, { timeout: 30000 });
    const opts = await page.$$eval('#packets option', os => os.map(o => ({ v: o.value, t: o.textContent })));
    const target = opts.find(o => { const m = /([0-9]+\.[0-9]+) s/.exec(o.t); return m && Math.abs(parseFloat(m[1]) - 6.22) < 0.15; });
    assert(target, 'Find packets did not offer 6.22 s: ' + JSON.stringify(opts));
    await page.selectOption('#packets', target.v);
    await page.waitForFunction(() => /Timing-equivalent/.test(document.querySelector('#driftInfo').textContent), null, { timeout: 15000 });
    let driftInfo = await page.textContent('#driftInfo');
    assert(!/No drift fit/.test(driftInfo), 'drift refused the clean packet: ' + driftInfo);
    assert(/SFD timing offset/.test(driftInfo), driftInfo);
    const startMatch = /Aligned points: start ([+-]?[0-9]+) Hz/.exec(driftInfo);
    assert(startMatch && Math.abs(parseFloat(startMatch[1])) < 20000, 'points not aligned to the carrier: ' + driftInfo);
    await page.check('#commonCrystal');
    await page.waitForTimeout(300);
    driftInfo = await page.textContent('#driftInfo');
    const res = /residual ([+-]?[0-9.]+) ppm/.exec(driftInfo);
    assert(res && Math.abs(parseFloat(res[1])) < 5, 'common-crystal residual: ' + driftInfo);
    console.log('ok Find packets fits 6.22 s; common-crystal residual ' + res[1] + ' ppm');

    // A manual start without an SFD must auto-refine to the nearby trace.
    await page.fill('#startTime', '6.500');
    await page.click('#useStart');
    await page.waitForFunction(() => /Timing-equivalent/.test(document.querySelector('#driftInfo').textContent), null, { timeout: 15000 });
    const refined = parseFloat(await page.inputValue('#startTime'));
    assert(Math.abs(refined - 6.225) < 0.05, 'manual start not refined: ' + refined);
    console.log('ok manual no-SFD start refined to the 6.22 s trace');
  }

  // Synthetic demo and optional screenshots.
  await page.click('#demo');
  await page.waitForFunction(() => /Carrier offset/.test(document.querySelector('#driftInfo').textContent), null, { timeout: 15000 });
  assert((await page.textContent('#driftInfo')).includes('Carrier offset'));
  await page.check('#commonCrystal');
  await page.waitForTimeout(300);
  const demoInfo = await page.textContent('#driftInfo');
  const demoRes = /residual ([+-]?[0-9.]+) ppm/.exec(demoInfo);
  assert(demoRes && Math.abs(parseFloat(demoRes[1])) < 0.5, 'demo common-crystal residual: ' + demoInfo);
  console.log('ok synthetic demo; common-crystal residual ' + demoRes[1] + ' ppm');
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
