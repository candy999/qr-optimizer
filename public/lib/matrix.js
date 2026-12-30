// 功能圖形、遮罩與資料模組的擺放順序。矩陣一律是 Uint8Array，索引 y * size + x，1 為深色。

import { alignmentPositions, FORMAT_BITS, spec } from './tables.js';
import { remainder } from './rs.js';

export const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const layouts = new Map();

/**
 * 與遮罩無關的版面：func 標出功能模組，base 是它們的顏色（格式資訊除外），
 * order[i] 是位元流第 i 個位元所在的模組。
 */
export function layout(version) {
  if (layouts.has(version)) return layouts.get(version);
  const size = 17 + 4 * version;
  const base = new Uint8Array(size * size);
  const func = new Uint8Array(size * size);
  const set = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    base[y * size + x] = dark ? 1 : 0;
    func[y * size + x] = 1;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  const align = alignmentPositions(version);
  const last = align.length - 1;
  align.forEach((cy, i) =>
    align.forEach((cx, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, (bits >>> i) & 1);
      set(b, a, (bits >>> i) & 1);
    }
  }
  // 格式資訊的位置先保留，顏色由 withFormat 依遮罩填入。
  for (let i = 0; i < 9; i++) {
    set(8, i, 0);
    set(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    set(size - 1 - i, 8, 0);
    set(8, size - 1 - i, 0);
  }
  set(6, 8, 1);
  set(8, 6, 1);
  const order = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
        if (!func[y * size + x]) order.push(y * size + x);
      }
  }
  const l = { size, base, func, order: Int32Array.from(order) };
  layouts.set(version, l);
  return l;
}

/** 功能圖形加上某等級與遮罩的格式資訊。 */
export function functionModules(version, level, mask) {
  const { size, base } = layout(version);
  const m = base.slice();
  const data = (FORMAT_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i) => (bits >>> i) & 1;
  const set = (x, y, v) => (m[y * size + x] = v);
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, 1);
  return m;
}

/** 資料碼字 → 送出順序的位元流（含糾錯碼字，長度為 raw，尾端的剩餘位元為 0）。 */
export function stream(dataBytes, version, level) {
  const s = spec(version, level);
  let at = 0;
  const full = s.blocks.map((len) => {
    const part = dataBytes.subarray(at, (at += len));
    const out = new Uint8Array(len + s.ec);
    out.set(part);
    out.set(remainder(part, s.ec), len);
    return out;
  });
  const bits = new Uint8Array(s.raw);
  s.sent.forEach(([b, i], k) => {
    for (let j = 0; j < 8; j++) bits[k * 8 + j] = (full[b][i] >>> (7 - j)) & 1;
  });
  return bits;
}

/** 資料位元 d（依碼字原本的順序）在送出的位元流裡的位置。 */
export function dataBitPositions(version, level) {
  const s = spec(version, level);
  const offsets = [];
  s.blocks.reduce((at, len) => (offsets.push(at), at + len), 0);
  const pos = new Int32Array(s.data * 8);
  s.sent.forEach(([b, i], k) => {
    if (i < s.blocks[b]) for (let j = 0; j < 8; j++) pos[(offsets[b] + i) * 8 + j] = k * 8 + j;
  });
  return pos;
}

/** 位元流套上遮罩、放進矩陣。 */
export function place(bits, version, level, mask) {
  const { size, order } = layout(version);
  const m = functionModules(version, level, mask);
  const fn = MASKS[mask];
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    m[p] = bits[i] ^ (fn(p % size, Math.floor(p / size)) ? 1 : 0);
  }
  return m;
}

/** 規格書的遮罩扣分，只用在「標準」模式挑遮罩。 */
export function penalty(m, size) {
  let score = 0;
  let dark = 0;
  const line = (get) => {
    let run = 0;
    let color = -1;
    let history = 0;
    for (let i = 0; i < size; i++) {
      const c = get(i);
      if (c === color) run++;
      else {
        if (run >= 5) score += run - 2;
        color = c;
        run = 1;
      }
      history = ((history << 1) | c) & 0x7ff;
      if (i >= 10 && (history === 0x5d0 || history === 0x05d)) score += 40;
    }
    if (run >= 5) score += run - 2;
  };
  for (let y = 0; y < size; y++) line((i) => m[y * size + i]);
  for (let x = 0; x < size; x++) line((i) => m[i * size + x]);
  for (let y = 0; y < size - 1; y++)
    for (let x = 0; x < size - 1; x++) {
      const p = y * size + x;
      if (m[p] === m[p + 1] && m[p] === m[p + size] && m[p] === m[p + size + 1]) score += 3;
    }
  for (let i = 0; i < m.length; i++) dark += m[i];
  const k = Math.ceil(Math.abs(dark * 20 - m.length * 10) / m.length) - 1;
  return score + Math.max(0, k) * 10;
}
