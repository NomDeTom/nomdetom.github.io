#!/usr/bin/env node
/* Tests for the LoRa I/Q viewer DSP.
 *
 * Synthetic cases are generated here. The optional real-capture case runs when
 * REAL_CAPTURE points at an IQ16 file; it is deliberately not committed.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const htmlPath = path.join(__dirname, '..', 'radio', 'lora-iq-viewer.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const match = html.match(/\/\/ BEGIN DSP([\s\S]*?)\/\/ END DSP/);
if (!match) throw new Error('DSP block not found');
const DSP = new Function(match[1] + '\nreturn DSP;')();

const readerMatch = html.match(/<script>\s*(\/\*[\s\S]*?root\.IQReaders[\s\S]*?)<\/script>/);
if (!readerMatch) throw new Error('IQ reader block not found');
const IQ = new Function(readerMatch[1] + '\nreturn globalThis.IQReaders;')();

function rng(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function makePacket(o) {
  const fs = o.fs || 250000, bw = o.bw || 250000, sf = o.sf || 11;
  const pre = o.pre || 8, payload = o.payload || 24;
  const cfo = o.cfoHz || 0, ppm = o.ppm || 0, noise = o.noise || 0, amp = o.amp || 20000;
  const M = 1 << sf, N = Math.round(M * fs / bw);
  const nSym = pre + 2 + payload, total = nSym * N + Math.round(N / 4);
  const out = new Float64Array(2 * total);
  const rnd = rng(o.seed || 1);
  const gauss = () => {
    let u = 0, v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const rate = bw / (N / fs);
  let idx = 0;
  for (let j = 0; j < nSym; j++) {
    if (j === pre + 2) idx += Math.round(N / 4);
    const down = j >= pre && j < pre + 2;
    const data = j < pre ? 0 : (j < pre + 2 ? 0 : Math.floor(rnd() * M));
    for (let k = 0; k < N; k++, idx++) {
      const tg = idx / fs, tau = ppm * 1e-6 * tg, u = k / fs - tau;
      const f0 = down ? bw / 2 : (-bw / 2 + data * bw / M);
      const slope = down ? -rate : rate;
      const ph = 2 * Math.PI * (f0 * u + 0.5 * slope * u * u + cfo * tg);
      out[2 * idx] = Math.round((Math.cos(ph) + gauss() * noise) * amp);
      out[2 * idx + 1] = Math.round((Math.sin(ph) + gauss() * noise) * amp);
    }
  }
  return { view: Int16Array.from(out), cfg: { fs, bw, sf } };
}

function makeNarrowband(o) {
  o = o || {};
  const fs = 250000, bw = 62500, sf = 8, offset = 90000;
  const symbols = o.symbols || 64, seed = o.seed || 7, noise = o.noise || 0.01, amp = 20000;
  const M = 1 << sf, N = Math.round(M * fs / bw);
  const total = Math.round(fs * 0.5);
  const out = new Float64Array(2 * total);
  const rnd = rng(seed);
  const gauss = () => {
    let u = 0, v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  for (let i = 0; i < total; i++) {
    out[2 * i] = gauss() * noise * amp;
    out[2 * i + 1] = gauss() * noise * amp;
  }
  const rate = bw / (N / fs);
  let idx = 20000;
  for (let j = 0; j < symbols; j++) {
    for (let k = 0; k < N; k++, idx++) {
      const t = k / fs;
      const ph = 2 * Math.PI * (-bw / 2 * t + 0.5 * rate * t * t + offset * t);
      out[2 * idx] += Math.cos(ph) * amp;
      out[2 * idx + 1] += Math.sin(ph) * amp;
    }
  }
  return { view: Int16Array.from(out), fs, bw, sf, offset };
}

function analyse(pkt) {
  const cfg = pkt.cfg, p = DSP.params(cfg);
  const a = DSP.analyzePacket(pkt.view, 'iq16', 0, cfg, p, { preamble: 8, anchor: 8, maxSymbols: 512 });
  const d = DSP.analyzeDrift(pkt.view, 'iq16', 0, cfg, p, { preamble: 8, maxSymbols: 512 });
  return { a, d };
}

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('ok ' + name);
}

ok('known carrier offset and clock error are recovered separately', () => {
  const { a, d } = analyse(makePacket({ cfoHz: 3000, ppm: 4, noise: 0.01, pre: 8, payload: 24, seed: 2 }));
  assert(Math.abs(a.timing.carrierHz - 3000) < 150, 'carrier ' + a.timing.carrierHz);
  assert(Math.abs(d.timing.ppm - 4) < 1.5, 'ppm ' + d.timing.ppm);
  assert(Math.abs(d.slopeHzPerS + 122) < 25, 'slope ' + d.slopeHzPerS);
});

ok('no-drift packet with peaks near half a bin shows no ramp', () => {
  const bin = 250000 / 2048;
  const { d } = analyse(makePacket({ cfoHz: bin * 0.5, ppm: 0, noise: 0.35, pre: 16, payload: 24, seed: 3 }));
  assert(Math.abs(d.slopeHzPerS) < 20, 'slope ' + d.slopeHzPerS);
  assert(Math.abs(d.timing.ppm) < 1, 'ppm ' + d.timing.ppm);
  assert(d.timing.uncertainCount > 0, 'expected half-bin symbols to be marked uncertain');
});


ok('SigMF centre frequency comes from captures[0] before global', () => {
  const meta = {
    global: { 'core:datatype': 'ci16_le', 'core:sample_rate': 250000, 'core:frequency': 1000000 },
    captures: [{ 'core:sample_start': 0, 'core:frequency': 869525000 }],
    annotations: []
  };
  const r = IQ.parseSigmf(meta, new ArrayBuffer(8));
  assert.strictEqual(r.centerHz, 869525000);
  assert.strictEqual(r.fs, 250000);
});

ok('SigMF centre falls back to the global field', () => {
  const meta = {
    global: { 'core:datatype': 'ci16_le', 'core:sample_rate': 250000, 'core:frequency': 433920000 },
    captures: [{ 'core:sample_start': 0 }],
    annotations: []
  };
  const r = IQ.parseSigmf(meta, new ArrayBuffer(8));
  assert.strictEqual(r.centerHz, 433920000);
});

ok('filename hints parse k/M units and a .bin raw file', () => {
  const h = IQ.hints('cap_fs250k_bw62.5k_f869.525M.iq16');
  assert.strictEqual(h.fs, 250000);
  assert.strictEqual(h.bw, 62500);
  assert.strictEqual(h.centerHz, 869525000);
  const r = IQ.parseRaw('cap_fs250k_bw62.5k_f869.525M.bin', new ArrayBuffer(16));
  assert.strictEqual(r.fmt, 'iq16');
  assert.strictEqual(r.fs, 250000);
  assert.strictEqual(r.centerHz, 869525000);
});


ok('Search traces identifies a BW62.5 SF8 chirp at +90 kHz', () => {
  const p = makeNarrowband();
  const rows = DSP.searchTraces(p.view, 'iq16', p.fs, 10, { nameBw: 62500, captureCentre: 0 });
  const row = rows.find(r => Math.abs(r.centre - 90000) < 12000 && Math.abs(r.bw - 62500) < 8000);
  assert(row, 'no 62.5 kHz row: ' + JSON.stringify(rows.map(r => ({ centre: r.centre, bw: r.bw, sf: r.sf }))));
  assert.strictEqual(row.sf, 8);
  assert.strictEqual(row.sources.bw, 'measured');
});


ok('drift axis uses round steps and does not force zero', () => {
  const a = DSP.niceAxis(2942, 3004);
  assert(a.lo <= 2942 && a.hi >= 3004, 'range ' + JSON.stringify(a));
  assert(a.lo > 0, 'axis should not include 0 here: ' + JSON.stringify(a));
  const mant = a.step / Math.pow(10, Math.floor(Math.log10(a.step)));
  assert([1, 2, 5].includes(Math.round(mant)), 'step ' + a.step);
  assert.strictEqual(a.lo, Math.round(a.lo / a.step) * a.step);
  assert.strictEqual(a.hi, Math.round(a.hi / a.step) * a.step);
});


ok('drift fit is refused when the start has no SFD', () => {
  const capDir = process.env.RX_CAPTURES;
  const base = 'bench-b21b_fs250k_bw62.5k_f869.525M';
  if (capDir && fs.existsSync(path.join(capDir, base + '.sigmf-meta'))) {
    const meta = JSON.parse(fs.readFileSync(path.join(capDir, base + '.sigmf-meta'), 'utf8'));
    const buf = fs.readFileSync(path.join(capDir, base + '.sigmf-data'));
    const r = IQ.parseSigmf(meta, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const cfg = { fs: 250000, bw: 250000, sf: 11 }, p = DSP.params(cfg);
    const packets = DSP.detectPackets(r.iq, 'iq16', cfg, p, 20);
    assert(packets.length, 'no detected packet');
    const a = DSP.analyzePacket(r.iq, 'iq16', packets[0].start, cfg, p, { preamble: 8, anchor: 8, maxSymbols: 512 });
    assert.strictEqual(a.sfdStart, null);
    assert(DSP.driftRefusal(a, 16), 'expected a refusal for the no-SFD start');
    // The same packet at the search-trace start does lock the SFD.
    const rows = DSP.searchTraces(r.iq, 'iq16', 250000, 20, { nameBw: 62500, captureCentre: r.centerHz });
    const row = rows.find(t => t.sf === 11 && Math.abs(t.centre) < 2000);
    assert(row, 'no clean SF11 row');
    const good = DSP.analyzePacket(r.iq, 'iq16', row.start, cfg, p, { preamble: 8, anchor: 8, maxSymbols: 512 });
    assert.notStrictEqual(good.sfdStart, null);
    assert.strictEqual(DSP.driftRefusal(good, 16), null);
    return;
  }
  const pkt = makePacket({ cfoHz: 3000, ppm: 4, noise: 0.01, pre: 8, payload: 24, seed: 2 });
  const cfg = pkt.cfg, p = DSP.params(cfg);
  const a = DSP.analyzePacket(pkt.view, 'iq16', 0, cfg, p, { preamble: 8, anchor: 8, maxSymbols: 512 });
  assert.notStrictEqual(a.sfdStart, null);
  assert.strictEqual(DSP.driftRefusal(a, 8), null);
  const late = DSP.analyzePacket(pkt.view, 'iq16', Math.floor(pkt.view.length / 2) - p.N, cfg, p, { preamble: 8, anchor: 8, maxSymbols: 512 });
  assert(DSP.driftRefusal(late, 8), 'expected a refusal at a noise start');
});

const real = process.env.REAL_CAPTURE;
if (real) {
  ok('real capture agrees with the SDR drift measurement', () => {
    const buf = fs.readFileSync(real);
    const view = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const cfg = { fs: 250000, bw: 250000, sf: 11 }, p = DSP.params(cfg);
    const packets = DSP.detectPackets(view, 'iq16', cfg, p, 20);
    const near = packets.filter(x => x.time > 1.0 && x.time < 1.3);
    assert(near.length, 'no packet near 1.1 s');
    const cand = near[0];
    const a = DSP.analyzePacket(view, 'iq16', cand.start, cfg, p, { preamble: 16, anchor: 8, maxSymbols: 240 });
    const d = DSP.analyzeDrift(view, 'iq16', cand.powerStart, cfg, p, { preamble: 16, maxSymbols: 240 });
    const expectedSlope = Number(process.env.REAL_SLOPE || -59.5);
    const expectedCarrier = Number(process.env.REAL_CARRIER || 1904);
    assert(Math.abs(d.slopeHzPerS - expectedSlope) < 20, 'slope ' + d.slopeHzPerS);
    assert(Math.abs(a.timing.carrierHz - expectedCarrier) < 600, 'carrier ' + a.timing.carrierHz);
    console.log('   real: slope ' + d.slopeHzPerS.toFixed(1) + ' Hz/s, carrier ' +
      a.timing.carrierHz.toFixed(0) + ' Hz');
  });
} else {
  console.log('skip real capture (set REAL_CAPTURE to run it)');
}

console.log(passed + ' viewer tests passed');
