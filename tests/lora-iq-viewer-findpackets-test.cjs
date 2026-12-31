#!/usr/bin/env node
/* Find packets must refine candidates to an SFD lock, merge duplicates and
 * order by time. Set RX_CAPTURES to the 2026-12-09 delivery folder; the test
 * is skipped when the folder is absent. */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const dir = process.env.RX_CAPTURES;
if (!dir || !fs.existsSync(dir)) {
  console.log('skip find-packets test (set RX_CAPTURES to the capture folder)');
  process.exit(0);
}
const html = fs.readFileSync(path.join(__dirname, '..', 'radio', 'lora-iq-viewer.html'), 'utf8');
const DSP = new Function(html.match(/\/\/ BEGIN DSP([\s\S]*?)\/\/ END DSP/)[1] + '\nreturn DSP;')();
const IQ = new Function(html.match(/<script>\s*(\/\*[\s\S]*?root\.IQReaders[\s\S]*?)<\/script>/)[1] + '\nreturn globalThis.IQReaders;')();

const expected = {
  'bench-b22_fs250k_bw62.5k_f869.525M': 4.08,
  'bench-b21a_fs250k_bw62.5k_f869.525M': 8.47,
  'bench-b21b_fs250k_bw62.5k_f869.525M': 6.22,
  'bench-p19_fs250k_bw62.5k_f869.525M': 4.20
};
const cfg = { fs: 250000, bw: 250000, sf: 11 }, p = DSP.params(cfg);
let checked = 0;

for (const m of fs.readdirSync(dir).filter(n => n.endsWith('.sigmf-meta')).sort()) {
  const base = m.slice(0, -'.sigmf-meta'.length);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, m), 'utf8'));
  const buf = fs.readFileSync(path.join(dir, base + '.sigmf-data'));
  const r = IQ.parseSigmf(meta, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const rows = DSP.searchTraces(r.iq, 'iq16', 250000, 20, { nameBw: 62500, captureCentre: r.centerHz });
  const cands = rows.filter(t => t.sf != null).map(t => ({
    start: t.start, strength: t.strength, sf: t.sf, bw: t.bw, trace: true
  }));
  for (const d of DSP.detectPackets(r.iq, 'iq16', cfg, p, 20)) {
    cands.push({ start: d.start, strength: d.strength });
  }
  const refined = DSP.refinePackets(r.iq, 'iq16', cfg, p, cands, 20, 16);
  for (let i = 1; i < refined.length; i++) {
    assert(refined[i].start >= refined[i - 1].start, base + ' not ordered by time');
  }
  for (const k of refined) {
    const c = { fs: 250000, bw: k.bw, sf: k.sf }, cp = DSP.params(c);
    const a = DSP.analyzePacket(r.iq, 'iq16', k.start, c, cp, { preamble: 16, anchor: 8, maxSymbols: 64 });
    assert.notStrictEqual(a.sfdStart, null, base + ' refined start without SFD at ' + (k.start / 250000).toFixed(3));
  }
  if (expected[base] != null) {
    const hit = refined.find(k => Math.abs(k.start / 250000 - expected[base]) < 0.06);
    assert(hit, base + ' missing clean packet at ' + expected[base] + ': ' +
      refined.map(k => (k.start / 250000).toFixed(3)).join(', '));
    const a = DSP.analyzePacket(r.iq, 'iq16', hit.start, cfg, p, { preamble: 16, anchor: 8, maxSymbols: 512 });
    assert.notStrictEqual(a.sfdStart, null, base + ' at ' + expected[base] + ' has no SFD');
    assert.strictEqual(DSP.driftRefusal(a, 16), null, base + ' at ' + expected[base] + ' is refused');
    checked++;
  }
}
assert.strictEqual(checked, Object.keys(expected).length, 'not all clean packets checked');
console.log(checked + ' clean SF11 packets found and fit');
