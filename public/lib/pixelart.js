// 點陣排版：把一句話和幾個點陣圖案排進 QR 裡，每個像素剛好是一個模組。
//
// 原理：資料後面的填充位元，每一個都對應矩陣上的一個模組，顏色可以直接指定。
// 這些模組就是畫布：字與圖案的像素設成深色，其餘設成淺色，糾錯碼字照算。
// 結果是完全合法的 QR，沒有犧牲任何糾錯能力。
//
// 版本 1–5（等級 L）只有一個 RS 區塊，畫布是一整片。更大的版本有多個區塊、碼字交錯擺放，
// 內容佔用的那一段會和可控的模組交錯；排版只用四周都可控的位置，自然落在後面那一整片乾淨的區域。

import { spec, alignmentPositions } from './tables.js';
import { applyCase } from './encode.js';
import { layout, stream, place, dataBitPositions } from './matrix.js';
import { measure } from './metrics.js';
import { rng } from './solver.js';
import { outline, render } from './svg.js';
import { pixelLine } from './font.js';
import { ICON_NAMES, icon } from './icons.js';
import { fit } from './fit.js';

export { ICON_NAMES };
const CANVAS_MAX = 13; // 再大的碼太密，不好掃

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

/** 在某個版本上排版。回傳每個畫布模組想要的顏色。 */
function arrange(version, freeStart, message, icons, rand, font) {
  const s = spec(version, 'L');
  const { size, order } = layout(version);
  const canvas = new Uint8Array(size * size);
  const pos = dataBitPositions(version, 'L');
  for (let d = freeStart; d < s.data * 8; d++) canvas[order[pos[d]]] = 1;
  const body = new Uint8Array(size * size);
  const target = new Uint8Array(size * size);
  const put = (shape, x, y) => {
    for (let v = y; v < y + shape.h; v++) for (let u = x; u < x + shape.w; u++) body[v * size + u] = 1;
    for (const [u, v] of shape.cells) target[(y + v) * size + x + u] = 1;
  };

  // 訊息：字越大越好，行數越少越好，位置越靠畫布中央越好。
  const known = (c) => c === ' ' || (font && pixelLine(font, c).w > 0);
  const clean = [...message].filter(known).join('').trim();
  const skipped = [...new Set([...message].filter((c) => !known(c)))].join('');
  let messageFits = !clean;
  if (clean) {
    let cx = 0, cy = 0, count = 0;
    for (let p = 0; p < canvas.length; p++) if (canvas[p]) (cx += p % size), (cy += Math.floor(p / size)), count++;
    cx /= count || 1;
    cy /= count || 1;
    const length = [...clean].length;
    // 先試不把英數單字切開的排法，真的放不下才切。
    const splits = (lines) => lines.some((l, i) => i && /[A-Za-z0-9]$/.test(lines[i - 1]) && /^[A-Za-z0-9]/.test(l) && !clean.includes(lines[i - 1] + ' ' + l));
    search: for (const [scale, allowSplit] of [[2, false], [1, false], [2, true], [1, true]])
      for (let n = length; n >= 1; n--) {
        const wrapped = wrap(clean, n);
        if (n < length && wrapped.length === wrap(clean, n + 1).length) continue;
        if (!allowSplit && splits(wrapped)) continue;
        const rows = wrapped.map((t) => pixelLine(font, t, scale));
        const w = Math.max(...rows.map((r) => r.w));
        const h = rows.reduce((a, r) => a + r.h + scale, -scale);
        const found = spots(canvas, body, size, w, h);
        if (!found.length) continue;
        const [x, y] = found.reduce((a, b) =>
          Math.hypot(b[0] + w / 2 - cx, b[1] + h / 2 - cy) < Math.hypot(a[0] + w / 2 - cx, a[1] + h / 2 - cy) ? b : a,
        );
        let top = y;
        for (const r of rows) {
          put(r, x + Math.floor((w - r.w) / 2), top);
          top += r.h + scale;
        }
        // 行與行之間的空白也算佔用，圖案不會擠進字裡。
        for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) body[v * size + u] = 1;
        messageFits = true;
        break search;
      }
  }

  // 圖案：打亂順序，每種最多放一個。
  const pool = icons.map((name) => ({ shape: icon(name), tie: rand() })).sort((a, b) => a.tie - b.tie);
  let placed = 0;
  for (const { shape } of pool) {
    if (placed >= 6) break;
    const found = spots(canvas, body, size, shape.w, shape.h);
    if (!found.length) continue;
    const [x, y] = found[Math.floor(rand() * found.length)];
    put(shape, x, y);
    placed++;
  }
  return { size, target, messageFits, placed, skipped };
}

/**
 * @param {string} text QR 的內容
 * @param {object} o
 * @param {string} [o.message] 寫在碼裡的字，需要 o.font
 * @param {object} [o.font] parseFont 或 loadFont 的結果
 * @param {string[]} [o.icons] 可用的圖案名稱（ICON_NAMES），預設全部；空陣列表示不放
 * @param {'dots'|'squares'} [o.shape] 其餘模組畫成圓點或方塊。字與圖案一律是方塊
 * @param {number} [o.seed] 換一個數字就換一張
 */
export function pixelArt(text, o = {}) {
  const { message = '', font, icons = ICON_NAMES, shape = 'dots', seed = 1, caseMode = 'smart' } = o;
  const { margin = 2, background = true, ink = '#111' } = o;
  const final = applyCase(text, caseMode);
  const first = fit(final, 'L');
  let chosen = null;
  let bits = first.bits;
  let version = first.version;
  if (first.version <= CANVAS_MAX) {
    // 從放得下內容的最小版本往上找，直到訊息寫得下、且至少放得進一個圖案。
    for (let v = first.version; v <= CANVAS_MAX; v++) {
      const f = fit(final, 'L', { minVersion: v });
      const freeStart = Math.min(spec(v, 'L').data * 8, f.bits.length + 4);
      const a = arrange(v, freeStart, message, icons, rng(seed), font);
      const good = a.messageFits && (a.placed > 0 || !icons.length);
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

  const art = chosen?.target ?? new Uint8Array(size * size);
  const svg =
    shape === 'squares'
      ? render(best.modules, size, { strategy: 'outline', margin, background, crisp: true }).svg
      : dots(best.modules, version, art, { seed, margin, background, ink });
  return {
    text: final,
    version,
    level: 'L',
    size,
    mask: best.mask,
    modules: best.modules,
    art,
    svg,
    bytes: svg.length,
    icons: chosen?.placed ?? 0,
    messageFits: chosen ? chosen.messageFits : !message.trim(),
    skipped: chosen ? chosen.skipped : '',
    canvas: !!chosen,
  };
}

// ---- 圓點畫法 ------------------------------------------------------------
// 字與圖案保持方塊，其餘的模組畫成圓頭的點與短線，圖案才跳得出來。

const f = (v) => String(Math.round(v * 100) / 100).replace(/^(-?)0\./, '$1.');
const pt = (x, y) => f(x) + (y < 0 ? '' : ' ') + f(y);

/** 圓角折線：每個點微微偏一點，轉角磨圓。只有一個點時是一個圓點。 */
function stroke(points, wobble, rand, closed = false) {
  const p = points.map(([x, y]) => [x + (rand() - 0.5) * wobble, y + (rand() - 0.5) * wobble]);
  if (p.length === 1) return `M${pt(p[0][0], p[0][1])}h.01`;
  if (!closed) return 'M' + pt(...p[0]) + 'L' + pt(...p[p.length - 1]);
  const toward = (a, b) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.min(0.3, d / 2) / d;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const q = p.slice(0, -1);
  const m = q.length;
  let d = 'M' + pt(...toward(q[0], q[1]));
  for (let i = 1; i <= m; i++) {
    const c = q[i % m];
    d += 'L' + pt(...toward(c, q[(i - 1 + m) % m])) + 'Q' + pt(...c) + ' ' + pt(...toward(c, q[(i + 1) % m]));
  }
  return d + 'z';
}

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

function dots(m, version, art, { seed, margin, background, ink }) {
  const { size } = layout(version);
  const rand = rng(seed * 7919 + 1);
  const done = Uint8Array.from(art);
  const rings = [];
  const fills = [];
  const block = (x, y, n) => {
    for (let v = y; v < y + n; v++) for (let u = x; u < x + n; u++) done[v * size + u] = 1;
  };
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    block(x, y, 7);
    rings.push(stroke(square(x + 0.5, y + 0.5, x + 6.5, y + 6.5), 0.04, rand, true));
    fills.push(stroke(square(x + 2.05, y + 2.05, x + 4.95, y + 4.95), 0.05, rand, true));
  }
  const align = alignmentPositions(version);
  const last = align.length - 1;
  const marks = [];
  align.forEach((cy, i) =>
    align.forEach((cx, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      block(cx - 2, cy - 2, 5);
      rings.push(stroke(square(cx - 1.5, cy - 1.5, cx + 2.5, cy + 2.5), 0.03, rand, true));
      marks.push(stroke([[cx + 0.5, cy + 0.5]], 0.04, rand));
    }),
  );
  // 相連的深色模組畫成一筆短線，落單的是一個點。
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
      marks.push(stroke(points, 0.06, rand));
    }

  const full = size + margin * 2;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-margin} ${-margin} ${full} ${full}">`;
  if (background) svg += `<path fill="#fff" d="M${pt(-margin, -margin)}h${full}v${full}h-${full}z"/>`;
  svg += `<g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">`;
  svg += `<path stroke-width=".96" d="${rings.join('')}"/>`;
  svg += `<path stroke-width="1" d="${marks.join('')}"/>`;
  svg += `</g><path fill="${ink}" d="${fills.join('')}"/>`;
  const stamp = outline(art, size);
  if (stamp.nodes) svg += `<path class="art" fill="${ink}" d="${stamp.d}"/>`;
  return svg + '</svg>';
}
