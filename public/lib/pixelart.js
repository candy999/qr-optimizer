// 點陣排版：把一句話和幾個點陣圖案排進 QR 裡，每個像素剛好是一個模組。
//
// 原理：資料後面的填充位元，每一個都對應矩陣上的一個模組，顏色可以直接指定。
// 這些模組就是畫布：字與圖案的像素設成深色，其餘設成淺色，糾錯碼字照算。
// 結果是完全合法的 QR，沒有犧牲任何糾錯能力。
//
// 版本 1–5（等級 L）只有一個 RS 區塊，畫布是一整片。更大的版本有多個區塊、碼字交錯擺放，
// 內容佔用的那一段會和可控的模組交錯；排版只用四周都可控的位置，自然落在後面那一整片乾淨的區域。

import { spec } from './tables.js';
import { applyCase } from './encode.js';
import { layout, stream, place, dataBitPositions } from './matrix.js';
import { measure } from './metrics.js';
import { rng } from './solver.js';
import { outline } from './svg.js';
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
function arrange(version, freeStart, message, icons, rand, font, spill) {
  const s = spec(version, 'L');
  const { size, order } = layout(version);
  const canvas = new Uint8Array(size * size);
  const pos = dataBitPositions(version, 'L');
  for (let d = freeStart; d < s.data * 8; d++) canvas[order[pos[d]]] = 1;
  const body = new Uint8Array(size * size);
  const target = new Uint16Array(size * size);
  // 不在畫布上、但屬於某個碼字的模組：硬改它的顏色等於弄壞那個碼字，要靠糾錯救回來。
  // owner 記的是它屬於第幾個碼字；force 記的是要硬改成什麼（-1 不改，0 淺，1 深）。
  const owner = new Int32Array(size * size).fill(-1);
  for (let k = 0; k < s.total * 8; k++) if (!canvas[order[k]]) owner[order[k]] = k >> 3;
  const force = new Int8Array(size * size).fill(-1);
  const budget = spill ? Math.floor(s.ec / 4) : 0; // 每個區塊最多弄壞幾個碼字：糾錯能力的一半
  const spent = s.blocks.map(() => new Set());
  /** 字可以超出畫布時的位置：格子不是功能圖形就行，但弄壞的碼字不能超過額度。 */
  const spillSpots = (w, h) => {
    const out = [];
    for (let y = 1; y + h < size; y++)
      next: for (let x = 1; x + w < size; x++) {
        const hit = s.blocks.map(() => new Set());
        for (let v = y - 1; v <= y + h; v++)
          for (let u = x - 1; u <= x + w; u++) {
            const p = v * size + u;
            if (canvas[p]) continue;
            if (owner[p] < 0) continue next;
            const set = hit[s.sent[owner[p]][0]];
            set.add(owner[p]);
            if (set.size > budget) continue next;
          }
        out.push([x, y]);
      }
    return out;
  };
  // target 裡的數字：0 淺色，1 文字，2 以上是第幾個圖案（上色用）。
  const put = (shape, x, y, id) => {
    for (let v = y; v < y + shape.h; v++) for (let u = x; u < x + shape.w; u++) body[v * size + u] = 1;
    for (const [u, v] of shape.cells) target[(y + v) * size + x + u] = id;
  };

  // 訊息：字越大越好，行數越少越好，位置越靠畫布中央越好。
  const known = (c) => c === ' ' || (font && pixelLine(font, c).w > 0);
  const clean = [...message].filter(known).join('').trim();
  const skipped = [...new Set([...message].filter((c) => !known(c)))].join('');
  let messageFits = !clean;
  let layoutScore = 7;
  if (clean) {
    let cx = 0, cy = 0, count = 0;
    for (let p = 0; p < canvas.length; p++) if (canvas[p]) (cx += p % size), (cy += Math.floor(p / size)), count++;
    cx /= count || 1;
    cy /= count || 1;
    if (budget) cx = cy = size / 2; // 可以超出畫布時，目標是整張碼的正中央
    const length = [...clean].length;
    // 把放得下的排法都算一遍，挑最好看的：不切開英數單字 > 不排成細長直條 > 字大。
    // 四個字就會排成 2×2 的方塊，而不是一字一行。
    const splits = (lines) => lines.some((l, i) => i && /[A-Za-z0-9]$/.test(lines[i - 1]) && /^[A-Za-z0-9]/.test(l) && !clean.includes(lines[i - 1] + ' ' + l));
    let pick = null;
    for (const scale of [2, 1])
      for (let n = length; n >= 1; n--) {
        const wrapped = wrap(clean, n);
        const rows = wrapped.map((t) => pixelLine(font, t, scale));
        const w = Math.max(...rows.map((r) => r.w));
        const h = rows.reduce((a, r) => a + r.h + scale, -scale);
        const score = (splits(wrapped) ? 0 : 4) + (h > w * 1.6 ? 0 : 2) + (scale === 2 ? 1 : 0);
        // 同分時挑最緊湊的（長邊最短），「掃描／我拉」勝過「掃描我／拉」。
        if (pick && (pick.score > score || (pick.score === score && Math.max(pick.w, pick.h) <= Math.max(w, h)))) continue;
        const found = budget ? spillSpots(w, h) : spots(canvas, body, size, w, h);
        if (found.length) pick = { score, rows, w, h, found, scale };
      }
    if (pick) {
      const { rows, w, h, found, scale } = pick;
      const [x, y] = found.reduce((a, b) =>
        Math.hypot(b[0] + w / 2 - cx, b[1] + h / 2 - cy) < Math.hypot(a[0] + w / 2 - cx, a[1] + h / 2 - cy) ? b : a,
      );
      let top = y;
      for (const r of rows) {
        put(r, x + Math.floor((w - r.w) / 2), top, 1);
        top += r.h + scale;
      }
      // 行與行之間的空白也算佔用，圖案不會擠進字裡。
      for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) body[v * size + u] = 1;
      // 超出畫布的部分（連同外圍一格的留白）硬改顏色。
      for (let v = y - 1; v <= y + h; v++)
        for (let u = x - 1; u <= x + w; u++) {
          const p = v * size + u;
          if (!canvas[p]) (force[p] = target[p] ? 1 : 0), (body[p] = 1);
        }
      messageFits = true;
      layoutScore = pick.score;
    }
  }

  // 圖案：把畫布鋪滿。先放真正的圖（每一輪每種最多一個，順序隨機），
  // 一個都放不下了才用小碎塊補縫，畫面才不會被碎塊佔滿。
  // 位置一律取最靠左上的空位，圖案才會一個挨一個，不留大片空白。
  const pool = icons.map((name) => ({ shape: icon(name), tie: rand() })).sort((a, b) => a.tie - b.tie);
  const big = (p) => p.shape.cells.length >= 9 && p.shape.w >= 4 && p.shape.h >= 4;
  let placed = 0;
  for (const group of [pool.filter(big), pool.filter((p) => !big(p))])
    for (let round = 0; round < 40; round++) {
      let any = false;
      for (const { shape } of group) {
        const found = spots(canvas, body, size, shape.w, shape.h);
        if (!found.length) continue;
        const [x, y] = found[0];
        put(shape, x, y, 2 + placed++);
        any = true;
      }
      if (!any) break;
    }
  return { size, target, messageFits, placed, skipped, layoutScore, force };
}

/**
 * @param {string} text QR 的內容
 * @param {object} o
 * @param {string} [o.message] 寫在碼裡的字，需要 o.font
 * @param {object} [o.font] parseFont 或 loadFont 的結果
 * @param {string[]} [o.icons] 可用的圖案名稱（ICON_NAMES），預設全部；空陣列表示不放
 * @param {boolean} [o.color] 圖案上色（都是夠深、掃得到的顏色）；文字與其餘模組維持墨色
 * @param {boolean} [o.spill] 讓文字超出畫布、往整張碼的中央靠：蓋掉的模組靠糾錯救回來，
 *   每個區塊最多用掉一半的糾錯能力。預設關閉（完全不犧牲糾錯）
 * @param {number} [o.seed] 換一個數字就換一張
 */
export function pixelArt(text, o = {}) {
  const { message = '', font, icons = ICON_NAMES, color = true, spill = false, seed = 1, caseMode = 'smart' } = o;
  const { margin = 2, background = true, ink = '#111' } = o;
  const final = applyCase(text, caseMode);
  const first = fit(final, 'L');
  let chosen = null;
  let bits = first.bits;
  let version = first.version;
  if (first.version <= CANVAS_MAX) {
    // 從放得下內容的最小版本往上找，直到訊息寫得下、且放得進幾個圖案。
    // 寫得下之後再多看幾個版本：如果大一點才能不排成細長直條、不切開單字，就用大的。
    // 字的大小不算在內，不會只為了把字放大就換成更密的碼。
    let fitAt = 0;
    let rank = -1;
    for (let v = first.version; v <= CANVAS_MAX; v++) {
      if (fitAt && v > fitAt + 3) break;
      const f = fit(final, 'L', { minVersion: v });
      const freeStart = Math.min(spec(v, 'L').data * 8, f.bits.length + 4);
      const a = arrange(v, freeStart, message, icons, rng(seed), font, spill);
      const good = a.messageFits && (a.placed >= 4 || !icons.length);
      // 都不理想時留最大的那個版本，畫布最寬。
      const r = good ? 10 + (a.layoutScore >> 1) : a.messageFits ? 1 : 0;
      if (!chosen || r > rank || (r === rank && r < 10)) {
        chosen = a;
        bits = f.bits;
        version = v;
        rank = r;
      }
      if (good && !fitAt) fitAt = v;
      if (good && a.layoutScore >= 6) break;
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
        if (!!chosen.target[order[pos[d]]] !== !!flat[order[pos[d]]]) data[d >> 3] |= 0x80 >> (d & 7);
    }
    const modules = place(stream(data, version, 'L'), version, 'L', mask);
    // 硬改超出畫布的模組，數一數每個區塊實際弄壞幾個碼字；剛好本來就是那個顏色的不算。
    const broken = s.blocks.map(() => new Set());
    if (chosen)
      for (let k = 0; k < s.total * 8; k++) {
        const p = order[k];
        if (chosen.force[p] < 0 || chosen.force[p] === modules[p]) continue;
        modules[p] = chosen.force[p];
        broken[s.sent[k >> 3][0]].add(k >> 3);
      }
    const damage = Math.max(...broken.map((b) => b.size));
    const score = damage * 1e6 + measure(modules, size).corners;
    if (!best || score < best.score) best = { modules, mask, score, damage };
  }

  const art = chosen?.target ?? new Uint16Array(size * size);
  const svg = draw(best.modules, size, art, { color, margin, background, ink });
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
    // 糾錯：最吃緊的那個區塊弄壞了幾個碼字、最多能救回幾個。damaged 為 0 表示完全沒犧牲。
    damaged: best.damage,
    correctable: Math.floor(s.ec / 2),
    messageFits: chosen ? chosen.messageFits : !message.trim(),
    skipped: chosen ? chosen.skipped : '',
    canvas: !!chosen,
  };
}

// ---- 畫出來 --------------------------------------------------------------
// 全部都是方塊，對齊格線。圖案可以各上一個顏色。

/** 夠深的顏色：轉成灰階後都比中間值暗，掃描器會當成深色。 */
export const PALETTE = ['#b01e52', '#1864ab', '#2b8a3e', '#5f3dc4', '#c2410c', '#0b7285', '#b02525', '#862e9c'];

function draw(m, size, art, { color, margin, background, ink }) {
  const layers = new Map();
  for (let p = 0; p < m.length; p++) {
    if (!m[p]) continue;
    const fill = color && art[p] >= 2 ? PALETTE[(art[p] - 2) % PALETTE.length] : ink;
    if (!layers.has(fill)) layers.set(fill, new Uint8Array(size * size));
    layers.get(fill)[p] = 1;
  }
  const full = size + margin * 2;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-margin} ${-margin} ${full} ${full}" shape-rendering="crispEdges">`;
  if (background) svg += `<path fill="#fff" d="M${-margin} ${-margin}h${full}v${full}h-${full}z"/>`;
  for (const [fill, layer] of layers) svg += `<path fill="${fill}" d="${outline(layer, size).d}"/>`;
  return svg + '</svg>';
}
