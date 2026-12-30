// 點陣字型：public/fonts/pixel7.bin（由 tools/build-font.cjs 從 BoutiqueBitmap7x7 轉出）。
// 每個字最多 8×8 像素；漢字佔 7×7，字寬含 1 像素間距。

/** @param {ArrayBuffer} buffer */
export function parseFont(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] !== 0x51 || b[1] !== 0x46 || b[2] !== 0x37 || b[3] !== 1) throw new Error('不是 pixel7 字型檔');
  const count = b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24);
  const code = (i) => b[8 + i * 12] | (b[9 + i * 12] << 8) | (b[10 + i * 12] << 16);
  return {
    count,
    /** @returns {{advance: number, rows: Uint8Array} | null} rows[y] 的最高位元是最左邊的像素 */
    glyph(cp) {
      let lo = 0;
      let hi = count - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const c = code(mid);
        if (c === cp) return { advance: b[11 + mid * 12], rows: b.subarray(12 + mid * 12, 20 + mid * 12) };
        if (c < cp) lo = mid + 1;
        else hi = mid - 1;
      }
      return null;
    },
  };
}

let loading = null;
/** 第一次用到時才下載（約 200 KB）。 */
export function loadFont(url = new URL('../fonts/pixel7.bin', import.meta.url)) {
  loading ??= fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error('字型下載失敗');
      return r.arrayBuffer();
    })
    .then(parseFont)
    .catch((e) => {
      loading = null;
      throw e;
    });
  return loading;
}

/** 這段字需要點陣字型嗎？（有 ASCII 以外的字元） */
export const needsFont = (message) => /[^\x00-\x7f]/.test(message ?? '');

/** 一行字 → 像素座標。不認得的字元略過；結果裁掉四周的空白。 */
export function pixelLine(font, text, scale = 1) {
  const cells = [];
  let x = 0;
  for (const ch of text) {
    if (ch === ' ') {
      x += 3 * scale;
      continue;
    }
    const g = font.glyph(ch.codePointAt(0));
    if (!g) continue;
    for (let y = 0; y < 8; y++)
      for (let k = 0; k < 8; k++)
        if (g.rows[y] & (0x80 >> k))
          for (let v = 0; v < scale; v++) for (let u = 0; u < scale; u++) cells.push([x + k * scale + u, y * scale + v]);
    x += g.advance * scale;
  }
  if (!cells.length) return { cells, strokes: [], w: 0, h: 0 };
  const x0 = Math.min(...cells.map((c) => c[0]));
  const y0 = Math.min(...cells.map((c) => c[1]));
  for (const c of cells) {
    c[0] -= x0;
    c[1] -= y0;
  }
  return {
    cells,
    strokes: [],
    w: Math.max(...cells.map((c) => c[0])) + 1,
    h: Math.max(...cells.map((c) => c[1])) + 1,
  };
}
