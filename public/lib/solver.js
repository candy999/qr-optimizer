// 求解器：在「掃出來仍是同一段文字」的所有合法 QR 之中，找幾何上最省的一個。
//
// 資料後面的填充位元掃描器不讀，可以任意設定。Reed-Solomon 對 XOR 是線性的，
// 所以翻轉一個填充位元 = 翻轉它自己的模組，加上同一區塊裡一組固定的糾錯模組。
// 這些「招式」張成一個仿射空間，空間裡每一點都是完全合法的 QR（沒有犧牲任何糾錯能力）。
// 位元少時窮舉（保證最佳），多時用模擬退火。

import { spec } from './tables.js';
import { unitRemainders, mul } from './rs.js';
import { layout, stream, functionModules, MASKS } from './matrix.js';
import { CORNERS } from './metrics.js';

const EXHAUSTIVE = 14; // 招式數不超過這個就窮舉
const BUDGET = 2.5e7; // 每個遮罩、每個目標大約可花的模組翻轉次數

/** 可重現的亂數。 */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param payload 資料位元（不含結束符）
 * @returns 與遮罩無關的題目：起始位元流、每個招式翻轉的位元流位置
 */
export function problem(version, level, payload) {
  const s = spec(version, level);
  const capacity = s.data * 8;
  if (payload.length > capacity) throw new Error('文字太長，放不進這個版本');
  const freeStart = Math.min(capacity, payload.length + 4);
  const data = new Uint8Array(s.data);
  payload.forEach((bit, i) => {
    if (bit) data[i >> 3] |= 0x80 >> (i & 7);
  });
  const start = stream(data, version, level);

  // 碼字在位元流裡的位置。
  const where = s.blocks.map((len) => new Int32Array(len + s.ec));
  s.sent.forEach(([b, i], k) => (where[b][i] = k));
  const offsets = [];
  s.blocks.reduce((at, len) => (offsets.push(at), at + len), 0);
  const units = new Map();
  const moves = [];
  for (let d = freeStart; d < capacity; d++) {
    const byte = d >> 3;
    let b = s.blocks.length - 1;
    while (offsets[b] > byte) b--;
    const i = byte - offsets[b];
    const len = s.blocks[b];
    if (!units.has(len)) units.set(len, unitRemainders(len, s.ec));
    const value = 0x80 >> (d & 7);
    const move = [where[b][i] * 8 + (d & 7)];
    units.get(len)[i].forEach((r, e) => {
      const v = mul(r, value);
      for (let j = 0; j < 8; j++) if ((v >> (7 - j)) & 1) move.push(where[b][len + e] * 8 + j);
    });
    moves.push(move);
  }
  // 碼字之後的剩餘位元，掃描器同樣不讀。
  for (let i = s.total * 8; i < s.raw; i++) moves.push([i]);
  return { version, level, start, moves, freeBits: moves.length };
}

/**
 * 在一個遮罩下求解。成本 = h × 水平黑白交界數 + v × 垂直交界數 + c × 輪廓轉角數。
 * @returns {{modules: Uint8Array, cost: number}} cost 是相對於起點的變化量
 */
export function solveMask(prob, mask, { h = 0, v = 0, c = 0 }, { rand = rng(1), effort = 1, tune = {} } = {}) {
  const { version, level, start } = prob;
  const { size, order } = layout(version);
  const W = size + 2; // 外圍墊一圈淺色，鄰居查表不用判斷邊界
  const g = new Uint8Array(W * W);
  const pad = (p) => (Math.floor(p / size) + 1) * W + (p % size) + 1;
  const base = functionModules(version, level, mask);
  for (let p = 0; p < base.length; p++) g[pad(p)] = base[p];
  const fn = MASKS[mask];
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    g[pad(p)] = start[i] ^ (fn(p % size, Math.floor(p / size)) ? 1 : 0);
  }
  const moves = prob.moves.map((m) => Int32Array.from(m, (i) => pad(order[i])));

  const flipCell = (p) => {
    const cur = g[p];
    let d = 0;
    if (h) d += h * ((g[p - 1] === cur ? 1 : -1) + (g[p + 1] === cur ? 1 : -1));
    if (v) d += v * ((g[p - W] === cur ? 1 : -1) + (g[p + W] === cur ? 1 : -1));
    if (c) {
      const a = p - W - 1;
      const win = (q) => CORNERS[g[q] | (g[q + 1] << 1) | (g[q + W] << 2) | (g[q + W + 1] << 3)];
      const before = win(a) + win(a + 1) + win(p - 1) + win(p);
      g[p] = cur ^ 1;
      d += c * (win(a) + win(a + 1) + win(p - 1) + win(p) - before);
    } else g[p] = cur ^ 1;
    return d;
  };
  const apply = (move) => {
    let d = 0;
    for (let i = 0; i < move.length; i++) d += flipCell(move[i]);
    return d;
  };

  let cost = 0;
  // 起點：每個自由模組先設成淺色。
  for (const move of moves) if (g[move[0]]) cost += apply(move);

  const n = moves.length;
  if (n && n <= EXHAUSTIVE) {
    // 格雷碼：每一步只動一個招式，走遍全部 2^n 種組合。
    let best = cost;
    let bestAt = 0;
    for (let i = 1; i < 1 << n; i++) {
      cost += apply(moves[31 - Math.clz32(i & -i)]);
      if (cost < best) {
        best = cost;
        bestAt = i;
      }
    }
    const last = (1 << n) - 1;
    const diff = (last ^ (last >> 1)) ^ (bestAt ^ (bestAt >> 1));
    for (let k = 0; k < n; k++) if ((diff >> k) & 1) apply(moves[k]);
    cost = best;
  } else if (n) {
    // 地形很崎嶇（一個招式會動到幾十個糾錯模組）：高溫只會把好不容易排整齊的填充區打亂。
    // 所以第一輪純貪婪下降，之後幾輪用低溫輕輕搖晃，留最好的一次。
    const work = moves.reduce((a, m) => a + m.length, 0) * 2;
    const total = Math.max(4, Math.floor((BUDGET * effort) / work));
    const passes = Math.min(tune.passes ?? 24, total);
    const runs = Math.max(1, Math.min(tune.runs ?? 4, Math.floor(total / passes)));
    const hot = (tune.hot ?? 0.3) * Math.max(h, v, c);
    const state = new Uint8Array(n); // 每個招式目前用了沒有
    let best = Infinity;
    let bestState = null;
    for (let run = 0; run < runs; run++) {
      for (let pass = 0; pass < passes; pass++) {
        const t = run === 0 || pass >= passes * 0.7 ? 0 : hot * 0.04 ** (pass / (passes * 0.7));
        let moved = false;
        for (let k = 0; k < n; k++) {
          const d = apply(moves[k]);
          if (d < 0 || (t > 0 && rand() < Math.exp(-d / t))) {
            cost += d;
            state[k] ^= 1;
            moved = true;
          } else apply(moves[k]);
        }
        if (t === 0 && !moved) break; // 已經到谷底
      }
      if (cost < best) {
        best = cost;
        bestState = state.slice();
      }
    }
    for (let k = 0; k < n; k++) if (state[k] !== bestState[k]) apply(moves[k]);
    cost = best;
  }

  const modules = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) modules[y * size + x] = g[(y + 1) * W + x + 1];
  return { modules, cost };
}
