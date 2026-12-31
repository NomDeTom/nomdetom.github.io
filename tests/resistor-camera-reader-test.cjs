#!/usr/bin/env node
/* The camera reader must find and name bands on made-up stripes with noise,
 * blur, glare and tinted light, and honour the tolerance-end setting. */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const file = process.env.READER_SOURCE || path.join(__dirname, '..', 'electronics', 'resistor-camera-reader.html');
const source = fs.readFileSync(file, 'utf8');
const READER = new Function(source.match(/\/\/ BEGIN READER([\s\S]*?)\/\/ END READER/)[1] + '\nreturn READER;')();
const HEX = Object.fromEntries(READER.COLOURS.map(c => [c.name, c.hex]));
const BODY = { tan: '#e6d2a8', blue: '#179bd2', lightblue: '#4fabde' };
const POS = { 3: [.14, .3, .46], 4: [.14, .3, .46, .8], 5: [.12, .25, .38, .51, .8], 6: [.12, .24, .36, .48, .66, .81] };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function stripe(names, o = {}) {
  const w = 420, h = 24, width = 0.07;
  let line = Array.from({ length: w }, (_, x) => {
    const at = x / w;
    if (o.background && (at < .05 || at > .95)) return rgb(o.background);
    if (o.background && (Math.abs(at - .065) < .01 || Math.abs(at - .935) < .01)) return [120, 159, 189]; // end blob
    const i = POS[names.length].findIndex(p => at >= p && at < p + width);
    const shade = 1 - 0.25 * Math.abs(at - .5);
    return rgb(i < 0 ? BODY[o.body || 'tan'] : HEX[names[i]]).map(v => v * shade);
  });
  if (o.reverse) line.reverse();
  const blur = o.blur === undefined ? 3 : o.blur;
  line = line.map((_, x) => [0, 1, 2].map(c => {
    let sum = 0, n = 0;
    for (let k = -blur; k <= blur; k++) if (line[x + k]) { sum += line[x + k][c]; n++; }
    return sum / n;
  }));
  const tint = o.tint || [1, 1, 1], data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const glare = y > 3 && y < 11 && x > 60 && x < 340 ? 110 : 0;
    data[(y * w + x) * 4 + c] = c === 3 ? 255 : line[x][c] * tint[c] + glare + (random() - .5) * 24;
  }
  return READER.findBands(READER.readStripe(data, w, h));
}

const samples = [
  ['Yellow', 'Violet', 'Red'], ['Yellow', 'Violet', 'Red', 'Gold'],
  ['Brown', 'Black', 'Orange', 'Gold'], ['Red', 'Red', 'Brown', 'Silver'],
  ['Blue', 'Grey', 'Green', 'Gold'], ['Orange', 'White', 'Gold', 'Gold'],
  ['Brown', 'Green', 'Black', 'Yellow', 'Brown'], ['Yellow', 'Violet', 'Black', 'Black', 'Brown'],
  ['Red', 'Yellow', 'White', 'Red', 'Brown'], ['Green', 'Blue', 'Black', 'Red', 'Red'],
  ['Yellow', 'Violet', 'Black', 'Red', 'Brown', 'Red']
];
const lights = { neutral: {}, warm: { tint: [1, .88, .68] }, cool: { tint: [.84, .94, 1] }, dim: { tint: [.6, .6, .6] }, blurred: { blur: 6 }, background: { background: '#f5b545' } };
let failures = 0;
const verbose = process.argv.includes('-v');
for (const [light, opts] of Object.entries(lights)) {
  for (const body of Object.keys(BODY)) {
    let bands = 0, right = 0, unsureWrong = 0, total = 0;
    for (const names of samples) for (const reverse of [false, true]) {
      total++;
      const found = stripe(names, { ...opts, body, reverse });
      const end = reverse ? 'left' : 'right';
      if (found && found.bands.length === names.length) bands++;
      const white = opts.tint && process.argv.includes('--white') ? READER.whiteGains(opts.tint.map(t => t * 250)) : null;
      const r = found && READER.decode(found, { end, body: 'auto', white });
      if (r && r.order && r.order.join() === names.join()) right++;
      else {
        if (r && r.bands && r.bands.some(b => b.sure < .8)) unsureWrong++;
        if (verbose) console.log('  miss', light, body, names.join(), '->', r && r.order ? r.order.join() : found && found.bands.length);
      }
      if (r && r.end) assert.strictEqual(r.end, end, 'the chosen tolerance end must be kept');
    }
    console.log(`${light.padEnd(11)}${body.padEnd(10)}found ${bands}/${total}  right ${right}/${total}  wrong but flagged ${unsureWrong}`);
    if (light === 'neutral' || light === 'background') { if (bands < total || right < total) failures++; }
    else if (bands < total * .9) failures++;
  }
}
// Auto must pick the right end from the gap and the values.
let auto = 0;
for (const names of samples) for (const reverse of [false, true]) {
  const r = READER.decode(stripe(names, { reverse }), { end: 'auto', body: 'auto' });
  if (r.end === (reverse ? 'left' : 'right')) auto++;
}
console.log(`auto tolerance end right ${auto}/${samples.length * 2}`);
assert.ok(auto >= samples.length * 2 - 1);
assert.strictEqual(failures, 0, 'some conditions fell below the limit');
// A reflection across the middle must not hide, add or recolour bands, and gold
// must be told from brown when both are on the same resistor.
function area(names, body, reverse) {
  const w = 288, h = 106, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = (reverse ? w - 1 - x : x) / w + (y - h / 2) * 0.0003;
    const i = POS[names.length].findIndex(p => at >= p && at < p + .07);
    const glare = Math.abs(y - h / 2) < 12 && [[.15, .3], [.45, .6], [.78, .95]].some(g => at > g[0] && at < g[1]) ? .85 : 0;
    const edge = 1 - .5 * Math.abs(y / h - .5);
    rgb(i < 0 ? BODY[body] : HEX[names[i]]).forEach((v, c) => {
      data[(y * w + x) * 4 + c] = v * edge * (1 - glare) + 255 * glare + (random() - .5) * 20;
    });
    data[(y * w + x) * 4 + 3] = 255;
  }
  return READER.combineLines(READER.readLines(data, w, h, 9));
}
let glareRight = 0, glareTotal = 0;
for (const body of ['tan', 'blue', 'lightblue']) for (const reverse of [false, true]) {
  for (const names of [...samples, ['Brown', 'Black', 'Black', 'Gold', 'Brown']]) {
    const r = READER.decode(area(names, body, reverse), { end: 'auto', body: 'auto' });
    glareTotal++;
    if (r && r.order && r.order.join() === names.join()) glareRight++;
    else if (verbose) console.log('  glare miss', body, reverse, names.join(), '->', r && r.order && r.order.join());
  }
}
console.log(`with reflections ${glareRight}/${glareTotal}`);
assert.ok(glareRight >= glareTotal * .95);
// Nothing to read must not invent a value.
const blank = new Uint8ClampedArray(420 * 24 * 4).fill(200);
assert.strictEqual(READER.decode(READER.findBands(READER.readStripe(blank, 420, 24)), { end: 'auto' }), null);
// Nor may bands on something that isn't a resistor, unless told to go ahead.
BODY.orange = '#f5a623';
const table = stripe(['Blue', 'Blue', 'Blue', 'Blue'], { body: 'orange' });
assert.ok(READER.decode(table, { end: 'auto', body: 'auto' }).notBody);
assert.ok(READER.decode(table, { end: 'auto', body: 'other' }).value);
console.log('ok');
