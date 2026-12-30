// 手繪風格：把訊息和塗鴉「排版」進 QR，再用麥克筆的筆觸把整張碼畫出來。
//
// 原理：資料後面的填充位元，每一個都對應矩陣上的一個模組，顏色可以直接指定。
// 這些模組就是畫布：字與塗鴉經過的設成深色，其餘設成淺色，糾錯碼字照算。
// 結果是完全合法的 QR，沒有犧牲任何糾錯能力。
//
// 版本 1–5（等級 L）只有一個 RS 區塊，畫布是一整片。更大的版本有多個區塊、碼字交錯擺放，
// 內容佔用的那一段會和可控的模組交錯；排版只用四周都可控的位置，自然落在後面那一整片乾淨的區域。

import { spec } from './tables.js';
import { applyCase } from './encode.js';
import { layout, stream, place, dataBitPositions } from './matrix.js';
import { outline } from './svg.js';
import { pixelLine } from './font.js';
import { alignmentPositions } from './tables.js';
import { measure } from './metrics.js';
import { rng } from './solver.js';
import { DOODLES, parse, line, cells } from './ink.js';
import { fit } from './fit.js';

export const DOODLE_NAMES = Object.keys(DOODLES);
const CANVAS_MAX = 13; // 再大的碼太密，手繪筆觸不好掃

/** 在畫布上找位置：圖形本身與外圍一格都必須在畫布內，且不碰到別的圖形。 */
function spots(canvas, body, size, w, h) {
  // 積分圖：任何矩形裡有幾個不能用的模組，四次查表就知道。
  const W = size + 1;
  const bad = new Int32Array(W * W);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      bad[(y + 1) * W + x + 1] = (canvas[p] && !body[p] ? 0 : 1) + bad[y * W + x + 1] + bad[(y + 1) * W + x] - bad[y * W + x];
    }
  const out = [];
  for (let y = 1; y + h < size; y++)
    for (let x = 1; x + w < size; x++) {
      const x0 = x - 1, y0 = y - 1, x1 = x + w + 1, y1 = y + h + 1;
      if (bad[y1 * W + x1] - bad[y0 * W + x1] - bad[y1 * W + x0] + bad[y0 * W + x0] === 0) out.push([x, y]);
    }
  return out;
}

/** 把訊息切成每行最多 n 個字元（盡量在空白處換行）。 */
function wrap(message, n) {
  const lines = [];
  for (let word of message.split(/\s+/).filter(Boolean)) {
    while ([...word].length > n) {
      lines.push([...word].slice(0, n).join(''));
      word = [...word].slice(n).join('');
    }
    const last = lines[lines.length - 1];
    if (last !== undefined && [...last].length + 1 + [...word].length <= n) lines[lines.length - 1] = last + ' ' + word;
    else lines.push(word);
  }
  return lines;
}

/** 在某個版本上排版。回傳畫好的圖形與每個畫布模組想要的顏色。 */
function arrange(version, freeStart, message, doodles, rand, font) {
  const s = spec(version, 'L');
  const { size, order } = layout(version);
  const canvas = new Uint8Array(size * size);
  const pos = dataBitPositions(version, 'L');
  for (let d = freeStart; d < s.data * 8; d++) canvas[order[pos[d]]] = 1;
  const body = new Uint8Array(size * size);
  const target = new Uint8Array(size * size);
  const drawings = [];
  const put = (shape, x, y, kind) => {
    for (let v = y; v < y + shape.h; v++) for (let u = x; u < x + shape.w; u++) body[v * size + u] = 1;
    const at = (shape.cells ?? cells(shape)).map(([u, v]) => [x + u, y + v]);
    for (const [u, v] of at) target[v * size + u] = 1;
    drawings.push({ kind, pixels: shape.cells ? at : [], strokes: shape.strokes.map((st) => st.map(([u, v]) => [x + u, y + v])) });
  };

  // 訊息：有中文等非 ASCII 字元時用點陣字型，否則用筆畫字。
  // 字越大越好，行數越少越好，位置越靠畫布中央越好。
  const write = font ? (t, scale) => pixelLine(font, t, scale) : (t, scale) => line(t, scale);
  const known = (c) => c === ' ' || write(c, 1).w > 0;
  const clean = [...(font ? message : message.toUpperCase())].filter(known).join('').trim();
  const skipped = [...message].filter((c) => !known(font ? c : c.toUpperCase())).join('');
  let messageFits = !clean;
  if (clean) {
    let cx = 0, cy = 0, count = 0;
    for (let p = 0; p < canvas.length; p++) if (canvas[p]) (cx += p % size), (cy += Math.floor(p / size)), count++;
    cx /= count || 1;
    cy /= count || 1;
    const length = [...clean].length;
    search: for (const scale of [2, 1])
      for (let n = length; n >= 1; n--) {
        const wrapped = wrap(clean, n);
        if (n < length && wrapped.length === wrap(clean, n + 1).length) continue;
        const rows = wrapped.map((t) => write(t, scale));
        const gap = font ? scale : 2;
        const w = Math.max(...rows.map((r) => r.w));
        const h = rows.reduce((a, r) => a + r.h + gap, -gap);
        const found = spots(canvas, body, size, w, h);
        if (!found.length) continue;
        const [x, y] = found.reduce((a, b) =>
          Math.hypot(b[0] + w / 2 - cx, b[1] + h / 2 - cy) < Math.hypot(a[0] + w / 2 - cx, a[1] + h / 2 - cy) ? b : a,
        );
        let top = y;
        for (const r of rows) {
          put(r, x + Math.floor((w - r.w) / 2), top, 'text');
          top += r.h + gap;
        }
        // 行與行之間的空白也算佔用，塗鴉不會擠進字裡。
        for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) body[v * size + u] = 1;
        messageFits = true;
        break search;
      }
  }

  // 塗鴉：先每種各試一次（大的先放，小的才不會把位置佔光），再用小的補空位。
  const pool = doodles.map((name) => ({ shape: parse(DOODLES[name]), tie: rand() }));
  pool.sort((a, b) => b.shape.w * b.shape.h - a.shape.w * a.shape.h || a.tie - b.tie);
  let placed = 0;
  for (const { shape } of [...pool, ...pool.slice().reverse()]) {
    if (placed >= 6) break;
    const found = spots(canvas, body, size, shape.w, shape.h);
    if (!found.length) continue;
    const [x, y] = found[Math.floor(rand() * found.length)];
    put(shape, x, y, 'doodle');
    placed++;
  }
  return { size, canvas, target, drawings, messageFits, placed, skipped };
}

/**
 * @param {string} text QR 的內容
 * @param {object} o
 * @param {string} [o.message] 寫在碼裡的字。純 ASCII 時用筆畫字（A–Z、0–9 與 !?.:-+/）；
 *   含中文等字元時需要 o.font（parseFont 或 loadFont 的結果），整句改用 7×7 點陣字
 * @param {string[]} [o.doodles] 可用的塗鴉名稱，預設全部；空陣列表示不畫
 * @param {number} [o.seed] 換一個數字就換一張
 */
export function handDrawn(text, o = {}) {
  const { message = '', doodles = DOODLE_NAMES, seed = 1, caseMode = 'smart', margin = 2, background = true, ink = '#111', font } = o;
  const pixel = font && /[^\x00-\x7f]/.test(message) ? font : null;
  const final = applyCase(text, caseMode);
  const first = fit(final, 'L');
  let chosen = null;
  let bits = first.bits;
  let version = first.version;
  if (first.version <= CANVAS_MAX) {
    // 從放得下內容的最小版本往上找，直到訊息寫得下、且至少畫得進一個塗鴉。
    for (let v = first.version; v <= CANVAS_MAX; v++) {
      const f = fit(final, 'L', { minVersion: v });
      const freeStart = Math.min(spec(v, 'L').data * 8, f.bits.length + 4);
      const a = arrange(v, freeStart, message, doodles, rng(seed), pixel);
      const good = a.messageFits && (a.placed > 0 || !doodles.length);
      // 都不理想時留最大的那個版本，畫布最寬。
      if (!chosen || good || a.messageFits || !chosen.messageFits) {
        chosen = a;
        bits = f.bits;
        version = v;
      }
      if (good) break;
    }
  }
  const s = spec(version, 'L');
  const { size, order } = layout(version);

  // 每個遮罩都能畫出同樣的畫布，挑其餘部分最乾淨（輪廓轉角最少）的。
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const data = new Uint8Array(s.data);
    bits.forEach((bit, i) => bit && (data[i >> 3] |= 0x80 >> (i & 7)));
    if (chosen) {
      const flat = place(new Uint8Array(s.raw), version, 'L', mask); // 全 0 的位元流套上遮罩後的樣子
      const pos = dataBitPositions(version, 'L');
      for (let d = Math.min(s.data * 8, bits.length + 4); d < s.data * 8; d++)
        if (chosen.target[order[pos[d]]] ^ flat[order[pos[d]]]) data[d >> 3] |= 0x80 >> (d & 7);
    }
    const modules = place(stream(data, version, 'L'), version, 'L', mask);
    const score = measure(modules, size).corners;
    if (!best || score < best.score) best = { modules, mask, score };
  }

  const drawings = chosen?.drawings ?? [];
  const svg = draw(best.modules, version, drawings, { seed, margin, background, ink });
  return {
    text: final,
    version,
    level: 'L',
    size,
    mask: best.mask,
    modules: best.modules,
    svg,
    bytes: svg.length,
    drawings: drawings.length,
    doodles: chosen?.placed ?? 0,
    messageFits: chosen ? chosen.messageFits : !message,
    skipped: chosen?.skipped ?? '',
    canvas: !!chosen,
  };
}

// ---- 筆觸 ----------------------------------------------------------------

const f = (v) => String(Math.round(v * 100) / 100).replace(/^(-?)0\./, '$1.');
const pt = (x, y) => f(x) + (y < 0 ? '' : ' ') + f(y);

/** 手畫的折線：每個點抖一下，轉角磨圓。只有一個點時是一個圓點。 */
function stroke(points, wobble, rand, closed = false) {
  const p = points.map(([x, y]) => [x + (rand() - 0.5) * wobble, y + (rand() - 0.5) * wobble]);
  if (p.length === 1) return `M${pt(p[0][0], p[0][1])}h.01`;
  const R = 0.3;
  const toward = (a, b) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.min(R, d / 2) / d;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const n = p.length;
  if (closed) {
    // 首尾同一點的封閉圖形：每個角都磨圓。
    const q = p.slice(0, -1);
    const m = q.length;
    let d = 'M' + pt(...toward(q[0], q[1]));
    for (let i = 1; i <= m; i++) {
      const c = q[i % m];
      d += 'L' + pt(...toward(c, q[(i - 1 + m) % m])) + 'Q' + pt(...c) + ' ' + pt(...toward(c, q[(i + 1) % m]));
    }
    return d + 'z';
  }
  let d = 'M' + pt(...p[0]);
  for (let i = 1; i < n - 1; i++) d += 'L' + pt(...toward(p[i], p[i - 1])) + 'Q' + pt(...p[i]) + ' ' + pt(...toward(p[i], p[i + 1]));
  return d + 'L' + pt(...p[n - 1]);
}

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

function draw(m, version, drawings, { seed, margin, background, ink }) {
  const { size } = layout(version);
  const rand = rng(seed * 7919 + 1);
  const done = new Uint8Array(size * size);
  const rings = [];
  const fills = [];
  const block = (x, y, n) => {
    for (let v = y; v < y + n; v++) for (let u = x; u < x + n; u++) done[v * size + u] = 1;
  };
  // 定位圖形：外框一筆畫成的方框，中間塗滿。
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    block(x, y, 7);
    rings.push(stroke(square(x + 0.5, y + 0.5, x + 6.5, y + 6.5), 0.04, rand, true));
    fills.push(stroke(square(x + 2.05, y + 2.05, x + 4.95, y + 4.95), 0.05, rand, true));
  }
  const align = alignmentPositions(version);
  const last = align.length - 1;
  const dots = [];
  align.forEach((cy, i) =>
    align.forEach((cx, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      block(cx - 2, cy - 2, 5);
      rings.push(stroke(square(cx - 1.5, cy - 1.5, cx + 2.5, cy + 2.5), 0.03, rand, true));
      dots.push(stroke([[cx + 0.5, cy + 0.5]], 0.04, rand));
    }),
  );
  // 字與塗鴉。
  const pen = [];
  const stamp = new Uint8Array(size * size);
  for (const { pixels } of drawings)
    for (const [x, y] of pixels) stamp[y * size + x] = done[y * size + x] = 1;
  for (const { strokes } of drawings)
    for (const s of strokes) {
      const points = s.map(([x, y]) => [x + 0.5, y + 0.5]);
      const closed = s.length > 2 && s[0][0] === s[s.length - 1][0] && s[0][1] === s[s.length - 1][1];
      pen.push(stroke(points, 0.07, rand, closed));
      for (const [x, y] of cells({ strokes: [s] })) done[y * size + x] = 1;
    }
  // 其餘的深色模組：相連的畫成一筆短線，落單的是一個點。
  const at = (x, y) => x >= 0 && y >= 0 && x < size && y < size && m[y * size + x] && !done[y * size + x];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!at(x, y)) continue;
      let w = 1;
      let h = 1;
      while (w < 5 && at(x + w, y)) w++;
      while (h < 5 && at(x, y + h)) h++;
      const points = [];
      for (let k = 0; k < Math.max(w, h); k++) {
        const [u, v] = w >= h ? [x + k, y] : [x, y + k];
        done[v * size + u] = 1;
        points.push([u + 0.5, v + 0.5]);
      }
      dots.push(stroke(points.length > 2 ? [points[0], points[points.length - 1]] : points, 0.06, rand));
    }

  const full = size + margin * 2;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-margin} ${-margin} ${full} ${full}">`;
  if (background) svg += `<path fill="#fff" d="M${pt(-margin, -margin)}h${full}v${full}h-${full}z"/>`;
  svg += `<g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">`;
  svg += `<path stroke-width=".96" d="${rings.join('')}"/>`;
  svg += `<path stroke-width="1" d="${dots.join('')}"/>`;
  if (pen.length) svg += `<path stroke-width=".74" d="${pen.join('')}"/>`;
  svg += `</g><path fill="${ink}" d="${fills.join('')}"/>`;
  // 點陣字照原樣蓋上去，只把角磨掉一點；筆畫細，方格才看得清楚。
  const type = outline(stamp, size);
  if (type.nodes) svg += `<path fill="${ink}" stroke="${ink}" stroke-width=".12" stroke-linejoin="round" d="${type.d}"/>`;
  svg += '</svg>';
  return svg;
}
