// 文字 → 位元流。用動態規劃把文字切成數字／英數／位元組三種模式中最省的組合。

const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const ALNUM_CODE = new Int8Array(128).fill(-1);
for (let i = 0; i < ALNUM.length; i++) ALNUM_CODE[ALNUM.charCodeAt(i)] = i;

// cost 以「六分之一位元」計，這樣三種模式的每字成本都是整數。
const MODES = [
  { name: 'numeric', id: 1, count: [10, 12, 14], cost: 20, fits: (c) => c >= 48 && c < 58 },
  { name: 'alphanumeric', id: 2, count: [9, 11, 13], cost: 33, fits: (c) => c < 128 && ALNUM_CODE[c] >= 0 },
  { name: 'byte', id: 4, count: [8, 16, 16], cost: 48, fits: () => true },
];

/** 字數欄位的寬度隨版本分三級。 */
export const versionClass = (version) => (version < 10 ? 0 : version < 27 ? 1 : 2);

/**
 * 大小寫處理。smart：網址的 scheme 與主機名稱不分大小寫，轉成大寫後可用較省的英數模式。
 */
export function applyCase(text, mode) {
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  if (mode === 'smart') {
    const m = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(?=[/?#]|$)/i.exec(text);
    if (m) return m[0].toUpperCase() + text.slice(m[0].length);
  }
  return text;
}

/** 最省的分段：[{ mode, from, to }]，位置以 UTF-8 位元組計。 */
export function segment(bytes, cls, only) {
  const n = bytes.length;
  if (!n) return [];
  const modes = only ? MODES.filter((m) => m.name === only) : MODES;
  const K = modes.length;
  const head = modes.map((m) => (4 + m.count[cls]) * 6);
  const ceil6 = (v) => Math.ceil(v / 6) * 6;
  let prev = new Array(K).fill(0);
  const back = [];
  for (let i = 0; i < n; i++) {
    const cur = new Array(K).fill(Infinity);
    const from = new Int8Array(K).fill(-1); // -1：延續同一段；否則是上一段的模式
    for (let k = 0; k < K; k++) {
      if (!modes[k].fits(bytes[i])) continue;
      if (i === 0) {
        cur[k] = head[k] + modes[k].cost;
        from[k] = k;
        continue;
      }
      cur[k] = prev[k] + modes[k].cost;
      for (let j = 0; j < K; j++) {
        const c = ceil6(prev[j]) + head[k] + modes[k].cost;
        if (j !== k && c < cur[k]) {
          cur[k] = c;
          from[k] = j;
        }
      }
    }
    back.push(from);
    prev = cur;
  }
  let k = 0;
  for (let j = 1; j < K; j++) if (ceil6(prev[j]) < ceil6(prev[k])) k = j;
  if (prev[k] === Infinity) throw new Error('這段文字無法用指定的模式編碼');
  const segs = [];
  let end = n;
  for (let i = n - 1; i >= 0; i--) {
    const f = back[i][k];
    if (i === 0 || f >= 0) {
      segs.unshift({ mode: modes[k], from: i, to: end });
      end = i;
      if (i > 0) k = f;
    }
  }
  return segs;
}

/** 文字的資料位元（不含結束符與填充）。 */
export function encode(text, cls, only) {
  const bytes = new TextEncoder().encode(text);
  const bits = [];
  const push = (value, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  const segments = segment(bytes, cls, only);
  for (const { mode, from, to } of segments) {
    const len = to - from;
    if (len >= 1 << mode.count[cls]) throw new Error('文字太長');
    push(mode.id, 4);
    push(len, mode.count[cls]);
    if (mode.id === 4) for (let i = from; i < to; i++) push(bytes[i], 8);
    else if (mode.id === 2)
      for (let i = from; i < to; i += 2) {
        if (i + 1 < to) push(ALNUM_CODE[bytes[i]] * 45 + ALNUM_CODE[bytes[i + 1]], 11);
        else push(ALNUM_CODE[bytes[i]], 6);
      }
    else
      for (let i = from; i < to; i += 3) {
        const k = Math.min(3, to - i);
        let v = 0;
        for (let j = 0; j < k; j++) v = v * 10 + bytes[i + j] - 48;
        push(v, k * 3 + 1);
      }
  }
  return { bits, segments: segments.map((s) => ({ mode: s.mode.name, length: s.to - s.from })) };
}
