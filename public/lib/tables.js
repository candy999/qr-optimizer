// QR Code 規格表（ISO/IEC 18004），版本 1–40、糾錯等級 L/M/Q/H。

export const LEVELS = ['L', 'M', 'Q', 'H'];
export const FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

// prettier-ignore
const EC_PER_BLOCK = {
  L: [7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
  M: [10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28],
  Q: [13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30,28,30,30,30,30,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
  H: [17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28,30,24,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
};
// prettier-ignore
const NUM_BLOCKS = {
  L: [1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25],
  M: [1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49],
  Q: [1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68],
  H: [1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81],
};

/** 扣掉功能圖形後，可放資料與糾錯碼的模組數。 */
export function rawModules(version) {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const a = Math.floor(version / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}

/** 對位圖形中心座標。 */
export function alignmentPositions(version) {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2;
  const size = 17 + 4 * version;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

const cache = new Map();

/**
 * 某版本與糾錯等級的結構。
 * blocks[b] = 第 b 個 RS 區塊的資料碼字數；sent[k] = 第 k 個送出的碼字是 [區塊, 區塊內位置]。
 */
export function spec(version, level) {
  const key = version + level;
  if (cache.has(key)) return cache.get(key);
  const raw = rawModules(version);
  const total = raw >> 3;
  const ec = EC_PER_BLOCK[level][version - 1];
  const count = NUM_BLOCKS[level][version - 1];
  const data = total - ec * count;
  const short = Math.floor(data / count);
  const longOnes = data % count;
  const blocks = Array.from({ length: count }, (_, b) => short + (b >= count - longOnes ? 1 : 0));
  const sent = [];
  for (let i = 0; i <= short; i++) blocks.forEach((len, b) => i < len && sent.push([b, i]));
  for (let i = 0; i < ec; i++) blocks.forEach((len, b) => sent.push([b, len + i]));
  const s = { version, level, size: 17 + 4 * version, raw, total, ec, data, blocks, sent, remainder: raw & 7 };
  cache.set(key, s);
  return s;
}
