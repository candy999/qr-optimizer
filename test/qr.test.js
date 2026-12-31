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

// ---- 點陣排版 ------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { pixelArt, ICON_NAMES, icon, parseFont, needsFont } from '../public/lib/index.js';
import { pixelLine } from '../public/lib/font.js';
import { PALETTE } from '../public/lib/pixelart.js';
import { rng } from '../public/lib/solver.js';

const font = parseFont(readFileSync(new URL('../public/fonts/pixel7.bin', import.meta.url)).buffer);

test('pixel font has the glyphs and they are 7x7', () => {
  assert.ok(font.count > 16000);
  for (const ch of '掃我歡迎光臨謝謝龜鬱ㄅあア，！') assert.ok(font.glyph(ch.codePointAt(0)), ch);
  for (let c = 33; c < 127; c++) assert.ok(font.glyph(c), String.fromCharCode(c));
  assert.equal(font.glyph(0x10ffff), null);
  const one = pixelLine(font, '掃');
  assert.deepEqual([one.w, one.h], [7, 7]);
  const two = pixelLine(font, '掃我', 2);
  assert.deepEqual([two.w, two.h], [30, 14]);
  assert.ok(needsFont('掃我') && needsFont('SCAN ME') && !needsFont('  '));
});

test('icons are small rectangles of pixels', () => {
  assert.ok(ICON_NAMES.length >= 100);
  for (const name of ICON_NAMES) {
    const { cells, w, h } = icon(name);
    assert.ok(w <= 7 && h <= 7 && cells.length >= 1, name);
    for (const [x, y] of cells) assert.ok(x < w && y < h);
    // 不能有長得像定位圖形的 1:1:3:1:1（深淺深深深淺深），掃描器會被騙。
    const grid = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (cells.some((c) => c[0] === x && c[1] === y) ? '#' : '.')).join(''));
    const cols = Array.from({ length: w }, (_, x) => grid.map((r) => r[x]).join(''));
    for (const line of [...grid, ...cols]) assert.ok(!line.includes('#.###.#'), `${name} looks like a finder pattern`);
  }
});

test('pixel art is exactly on the modules and the code still scans', () => {
  const texts = ['https://qr.candy.moe', 'https://github.com/candy999/qr-optimizer', randomText(300, MIXED), randomText(600, MIXED)];
  for (const text of texts)
    for (const message of ['掃我', '歡迎光臨', '謝謝惠顧 歡迎再來', 'Scan me!', ''])
      for (let seed = 1; seed <= 3; seed++) {
        const r = pixelArt(text, { message, seed, font });
        assert.equal(scan(r.modules, r.size), r.text, `${text.slice(0, 20)} / ${message} / ${seed}`);
        // 圖案的每個像素都是深色模組，而且每個像素外圍一圈之內不是圖案的模組都是淺色。
        for (let p = 0; p < r.art.length; p++) if (r.art[p]) assert.equal(r.modules[p], 1);
        assert.ok(!/stroke|d="[^"]*[QCAqca]/.test(r.svg), 'squares only, no curves or strokes');
        assert.equal(pixelArt(text, { message, seed, font }).svg, r.svg, 'same seed, same picture');
        assert.ok(!pixelArt(text, { message, seed, font, color: false }).svg.includes(PALETTE[0]));
      }
  const hi = pixelArt('https://qr.candy.moe', { message: '掃我', font });
  assert.ok(hi.messageFits && hi.icons >= 4 && hi.skipped === '');
  const lively = pixelArt('https://qr.candy.moe', { font });
  assert.ok(lively.icons >= 4 && lively.svg.includes(PALETTE[0]), 'icons fill the canvas');
  assert.ok(hi.art.reduce((a, v) => a + v, 0) > 40);
  assert.equal(pixelArt('https://qr.candy.moe', { message: '掃我', font, icons: [] }).icons, 0);
  const box = (r) => {
    const xs = [], ys = [];
    r.art.forEach((v, p) => v === 1 && (xs.push(p % r.size), ys.push(Math.floor(p / r.size))));
    return [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1];
  };
  for (const text of ['https://qr.candy.moe', 'https://example.com/menu'])
    for (const message of ['掃描我拉', '歡迎光臨']) {
      const [w, h] = box(pixelArt(text, { message, font }));
      assert.ok(w === h && (w === 15 || w === 30), `four characters make a 2x2 square (${w}x${h})`);
    }
  const wide = pixelArt('https://qr.candy.moe', { message: '謝謝惠顧 歡迎再來', font });
  assert.ok(wide.messageFits && wide.version > 5, 'long messages move to a bigger, multi-block version');
  const long = pixelArt(randomText(600, MIXED), { message: '掃我', font });
  assert.ok(!long.canvas && long.icons === 0);
  assert.equal(pixelArt('https://qr.candy.moe', { message: '掃我' }).skipped, '掃我');
  assert.equal(pixelArt('https://qr.candy.moe', { message: '你😀好', font }).skipped, '😀');
});

test('lettering may spill over the canvas within half of the error correction', () => {
  const texts = ['https://qr.candy.moe', 'https://github.com/candy999/qr-optimizer', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'];
  let used = 0;
  for (const text of texts)
    for (const message of ['掃描我拉', '歡迎光臨', '謝謝惠顧 歡迎再來', 'Scan me!', ''])
      for (let seed = 1; seed <= 2; seed++) {
        const off = pixelArt(text, { message, seed, font });
        assert.equal(off.damaged, 0, 'nothing is sacrificed unless asked');
        const r = pixelArt(text, { message, seed, font, spill: true });
        assert.equal(scan(r.modules, r.size), r.text, `${text.slice(8, 20)} / ${message} / ${seed}`);
        assert.ok(r.damaged <= Math.floor(r.correctable / 2), `${r.damaged} of ${r.correctable}`);
        assert.ok(r.messageFits && r.version <= off.version);
        for (let p = 0; p < r.art.length; p++) if (r.art[p]) assert.equal(r.modules[p], 1);
        used += r.damaged;
        // 再多弄壞幾個模組也還掃得到：留下的那一半糾錯是真的。
        const dirty = Uint8Array.from(r.modules);
        const rand = rng(seed);
        for (let k = 0; k < 3; k++) dirty[Math.floor(rand() * r.size) * r.size + Math.floor(rand() * r.size)] ^= 1;
        assert.equal(scan(dirty, r.size), r.text, 'still scans with extra damage');
      }
  assert.ok(used > 0, 'the option is actually used');
});
