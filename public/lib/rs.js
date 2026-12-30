// GF(256) 上的 Reed-Solomon 糾錯碼。

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);
for (let i = 0, v = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = v;
  LOG[v] = i;
  v <<= 1;
  if (v & 256) v ^= 0x11d;
}
export const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

const generators = new Map();
/** 生成多項式的係數，最高次項的 1 省略。 */
export function generator(degree) {
  if (generators.has(degree)) return generators.get(degree);
  const g = new Uint8Array(degree);
  g[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      g[j] = mul(g[j], root);
      if (j + 1 < degree) g[j] ^= g[j + 1];
    }
    root = mul(root, 2);
  }
  generators.set(degree, g);
  return g;
}

/** 一個區塊資料碼字的糾錯碼字。 */
export function remainder(data, degree) {
  const g = generator(degree);
  const r = new Uint8Array(degree);
  for (const b of data) {
    const f = b ^ r[0];
    r.copyWithin(0, 1);
    r[degree - 1] = 0;
    if (f) for (let i = 0; i < degree; i++) r[i] ^= mul(g[i], f);
  }
  return r;
}

/**
 * 區塊內每個位置放「值 1」時的糾錯碼字：out[i] 對應資料位置 i。
 * RS 是線性的，其他值只要整組乘上去。
 */
export function unitRemainders(length, degree) {
  const g = generator(degree);
  const out = new Array(length);
  let r = Uint8Array.from(g);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = r;
    const next = new Uint8Array(degree);
    const f = r[0];
    for (let j = 0; j < degree; j++) next[j] = (j + 1 < degree ? r[j + 1] : 0) ^ mul(g[j], f);
    r = next;
  }
  return out;
}
