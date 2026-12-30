import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { optimize, OBJECTIVES, STRATEGIES, render, measure, png } from '../public/lib/index.js';
import { applyCase, encode } from '../public/lib/encode.js';
import { LEVELS } from '../public/lib/tables.js';

const require = createRequire(import.meta.url);
const jsQR = require('jsqr');
const qrcode = require('qrcode-generator');

/** 把矩陣放大成像素，交給獨立的解碼器。 */
function scan(modules, size, scale = 4, margin = 4) {
  const full = (size + margin * 2) * scale;
  const data = new Uint8ClampedArray(full * full * 4).fill(255);
  for (let y = 0; y < full; y++)
    for (let x = 0; x < full; x++) {
      const r = Math.floor(y / scale) - margin;
      const c = Math.floor(x / scale) - margin;
      if (r >= 0 && c >= 0 && r < size && c < size && modules[r * size + c]) {
        const p = (y * full + x) * 4;
        data[p] = data[p + 1] = data[p + 2] = 0;
      }
    }
  return jsQR(data, full, full)?.data;
}

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const randomText = (n, alphabet) => Array.from({ length: n }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
const MIXED = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~/?=&%';

test('matches qrcode-generator module for module', () => {
  for (const level of LEVELS)
    for (const n of [1, 7, 20, 45, 90, 180, 400, 900]) {
      const text = randomText(n, MIXED);
      const ref = qrcode(0, level);
      ref.addData(text, 'Byte');
      ref.make();
      const size = ref.getModuleCount();
      const want = Array.from({ length: size * size }, (_, i) => (ref.isDark(Math.floor(i / size), i % size) ? 1 : 0));
      const got = [0, 1, 2, 3, 4, 5, 6, 7].map((mask) =>
        optimize(text, { level, objective: 'standard', caseMode: 'keep', segmentation: 'byte', mask }),
      );
      assert.equal(got[0].size, size, `size for ${n} chars at ${level}`);
      assert.ok(got.some((g) => g.modules.every((v, i) => v === want[i])), `no mask matches for ${n} chars at ${level}`);
    }
});

test('every objective still scans as the same text', () => {
  const texts = [
    'https://example.com',
    'https://candy.moe/qr/',
    'HTTPS://EXAMPLE.COM/A/B?C=1',
    '0123456789012345678901234567890',
    'https://example.com/path/To/Some-Page?id=123456789&ref=abc#frag',
    '中文也可以 ✓ emoji 🍬',
    'WIFI:T:WPA;S:my network;P:pass1234;;',
    randomText(150, MIXED),
    randomText(600, MIXED),
  ];
  for (const text of texts)
    for (const objective of OBJECTIVES)
      for (const level of objective === 'bytes' ? LEVELS : ['L']) {
        const r = optimize(text, { objective, level, effort: 0.2 });
        assert.equal(scan(r.modules, r.size), r.text, `${objective}/${level}: ${text.slice(0, 30)}`);
      }
});

test('optimised results are never worse than the standard code', () => {
  for (const n of [10, 25, 60, 120, 300]) {
    const text = 'https://example.com/' + randomText(n, MIXED);
    const o = { effort: 0.2 };
    const b = optimize(text, { ...o, objective: 'bytes' });
    assert.ok(b.bytes <= b.baseline.bytes);
    const nodes = optimize(text, { ...o, objective: 'nodes' });
    assert.ok(nodes.nodes <= nodes.baseline.nodes);
    const v = optimize(text, { ...o, objective: 'vertical' });
    assert.ok(v.metrics.vRuns <= v.baseline.metrics.vRuns);
    assert.equal(v.strategy, 'stroke-v');
    const h = optimize(text, { ...o, objective: 'horizontal' });
    assert.ok(h.metrics.hRuns <= h.baseline.metrics.hRuns);
    assert.equal(h.strategy, 'stroke-h');
  }
});

test('smart case only touches scheme and host', () => {
  assert.equal(applyCase('https://Example.com/Path?q=a', 'smart'), 'HTTPS://EXAMPLE.COM/Path?q=a');
  assert.equal(applyCase('http://example.com:8080', 'smart'), 'HTTP://EXAMPLE.COM:8080');
  assert.equal(applyCase('https://user:pw@example.com/', 'smart'), 'https://user:pw@example.com/');
  assert.equal(applyCase('mailto:someone@example.com', 'smart'), 'mailto:someone@example.com');
});

test('mixed segmentation is never longer than byte mode', () => {
  for (let i = 0; i < 200; i++) {
    const text = randomText(1 + Math.floor(rand() * 80), i % 2 ? MIXED : '0123456789ABCDEF:/.$ abc');
    for (const cls of [0, 1, 2]) assert.ok(encode(text, cls).bits.length <= encode(text, cls, 'byte').bits.length);
  }
  assert.deepEqual(encode('HTTPS://EXAMPLE.COM/123456789012', 0).segments, [
    { mode: 'alphanumeric', length: 20 },
    { mode: 'numeric', length: 12 },
  ]);
});

/** 照 SVG 路徑把圖重畫一次，確認每種畫法都和矩陣一致。 */
function rasterise(svg, size, margin) {
  const grid = new Uint8Array(size * size);
  const d = /<path (stroke="#000" )?d="([^"]+)"\/><\/svg>$/.exec(svg);
  const stroke = !!d[1];
  const tokens = d[2].match(/[a-zA-Z]|-?\d*\.?\d+/g);
  let x = 0, y = 0, sx = 0, sy = 0, i = 0;
  const edges = []; // 垂直邊，給填色用
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'm') {
      const a = +tokens[i++], b = +tokens[i++];
      [x, y] = cmd === 'M' ? [a, b] : [x + a, y + b];
      [sx, sy] = [x, y];
    } else if (cmd === 'h' || cmd === 'v') {
      const len = +tokens[i++];
      const [nx, ny] = cmd === 'h' ? [x + len, y] : [x, y + len];
      if (stroke) {
        assert.ok(len > 0);
        for (let k = 0; k < len; k++) {
          const p = cmd === 'h' ? y * size + x + k : (y + k) * size + x;
          assert.equal(grid[p], 0, 'strokes overlap');
          grid[p] = 1;
        }
      } else if (cmd === 'v') edges.push([x, Math.min(y, ny), Math.max(y, ny)]);
      [x, y] = [nx, ny];
    } else if (cmd === 'z') {
      if (x === sx && y !== sy) edges.push([x, Math.min(y, sy), Math.max(y, sy)]);
      [x, y] = [sx, sy];
    } else assert.fail('unexpected command ' + cmd);
  }
  if (!stroke)
    for (let r = 0; r < size; r++) {
      const cuts = edges.filter(([, a, b]) => a <= r && r < b).map(([ex]) => ex).sort((a, b) => a - b);
      for (let k = 0; k < cuts.length; k += 2) for (let c = cuts[k]; c < cuts[k + 1]; c++) grid[r * size + c] ^= 1;
    }
  return grid;
}

test('every SVG strategy draws exactly the matrix', () => {
  for (const text of ['https://example.com', randomText(200, MIXED)]) {
    const r = optimize(text, { objective: 'bytes', effort: 0.2 });
    const m = measure(r.modules, r.size);
    for (const strategy of STRATEGIES)
      for (const margin of [0, 1, 4]) {
        const out = render(r.modules, r.size, { strategy, margin });
        assert.deepEqual(rasterise(out.svg, r.size, margin), r.modules, strategy);
        assert.equal(out.bytes, Buffer.byteLength(out.svg));
        assert.equal(out.nodes, strategy === 'outline' ? m.corners : 2 * (strategy === 'stroke-h' ? m.hRuns : m.vRuns));
        const [, ox, oy] = /viewBox="(\S+) (\S+)/.exec(out.svg);
        assert.equal(+ox + 0, 0 - margin - (strategy === 'stroke-v' ? 0.5 : 0));
        assert.equal(+oy + 0, 0 - margin - (strategy === 'stroke-h' ? 0.5 : 0));
      }
  }
});

test('png is a valid 1-bit image of the right size', async () => {
  const r = optimize('https://example.com');
  const bytes = await png(r.modules, r.size, { scale: 3, margin: 2 });
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(new DataView(bytes.buffer).getUint32(16), (r.size + 4) * 3);
});

// ---- 手繪排版 ------------------------------------------------------------

import { handDrawn, DOODLE_NAMES } from '../public/lib/index.js';
import { GLYPHS, DOODLES, parse, cells, line } from '../public/lib/ink.js';

test('every glyph and doodle stays on the lattice', () => {
  for (const [name, src] of [...Object.entries(GLYPHS), ...Object.entries(DOODLES)]) {
    const shape = parse(src);
    for (const [x, y] of cells(shape)) assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0, name);
  }
  for (const ch of Object.keys(GLYPHS)) assert.ok(parse(GLYPHS[ch]).h <= 5 && parse(GLYPHS[ch]).w <= 3, ch);
  assert.equal(line('A B').w, 3 + 1 + 2 + 3);
});

test('hand-drawn codes are valid and carry the drawing', () => {
  const texts = ['https://qr.candy.moe', 'https://example.com/a/b?c=1', 'https://github.com/candy999/qr-optimizer', randomText(300, MIXED), randomText(600, MIXED)];
  for (const text of texts)
    for (const message of ['SCAN ME', 'HI', '', 'A MUCH LONGER MESSAGE 123'])
      for (let seed = 1; seed <= 4; seed++) {
        const r = handDrawn(text, { message, seed });
        assert.equal(scan(r.modules, r.size), r.text, `${text.slice(0, 20)} / ${message} / ${seed}`);
        assert.ok(!r.svg.includes(message) || !message);
        assert.equal(handDrawn(text, { message, seed }).svg, r.svg, 'same seed, same picture');
      }
  const hi = handDrawn('https://qr.candy.moe', { message: 'HI' });
  assert.ok(hi.messageFits && hi.doodles > 0 && hi.version <= 5);
  const wide = handDrawn('https://qr.candy.moe', { message: 'A MUCH LONGER MESSAGE 123' });
  assert.ok(wide.messageFits && wide.version > 5, 'long messages move to a bigger, multi-block version');
  assert.equal(handDrawn('https://qr.candy.moe', { message: 'HI', doodles: [] }).doodles, 0);
  const long = handDrawn(randomText(600, MIXED), { message: 'HI' });
  assert.ok(!long.canvas && long.drawings === 0);
  assert.ok(DOODLE_NAMES.length >= 5);
});

// ---- 中文點陣字 ----------------------------------------------------------

import { readFileSync } from 'node:fs';
import { parseFont, needsFont } from '../public/lib/index.js';
import { pixelLine } from '../public/lib/font.js';

const font7 = parseFont(readFileSync(new URL('../public/fonts/pixel7.bin', import.meta.url)).buffer);

test('pixel font has the glyphs and they are 7x7', () => {
  assert.ok(font7.count > 16000);
  for (const ch of '掃我歡迎光臨謝謝龜鬱ㄅあア，！') assert.ok(font7.glyph(ch.codePointAt(0)), ch);
  for (let c = 33; c < 127; c++) assert.ok(font7.glyph(c), String.fromCharCode(c));
  assert.equal(font7.glyph(0x10ffff), null);
  const one = pixelLine(font7, '掃');
  assert.deepEqual([one.w, one.h], [7, 7]);
  const two = pixelLine(font7, '掃我', 2);
  assert.deepEqual([two.w, two.h], [30, 14]);
  assert.ok(needsFont('掃我') && !needsFont('SCAN ME'));
});

test('chinese lettering lands in the code and it still scans', () => {
  for (const text of ['https://qr.candy.moe', 'https://github.com/candy999/qr-optimizer'])
    for (const message of ['掃我', '歡迎光臨', '謝謝惠顧 歡迎再來', '加我LINE好友'])
      for (let seed = 1; seed <= 2; seed++) {
        const r = handDrawn(text, { message, seed, font: font7 });
        assert.equal(scan(r.modules, r.size), r.text, `${message} / ${seed}`);
        assert.ok(r.messageFits && r.version <= 13 && r.skipped === '', message);
        assert.ok(r.svg.includes('stroke-width=".12"'), 'lettering layer is drawn');
      }
  const none = handDrawn('https://qr.candy.moe', { message: '掃我' });
  assert.equal(none.skipped, '掃我');
});
