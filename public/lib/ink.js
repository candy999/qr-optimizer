// 手繪用的字與塗鴉。全部畫在「模組中心」構成的格點上：
// 一筆是一串格點 "xy"，相鄰兩點只能是水平、垂直或 45 度，這樣筆畫經過哪些模組一目了然。
// 逗號分開不同的筆畫；只有一個點的筆畫是一個圓點。

// 字高 5 格，寬 1–3 格。
export const GLYPHS = {
  A: '04 01 10 21 24,02 22',
  B: '04 00 10 21 12 23 14 04,02 12',
  C: '20 10 01 03 14 24',
  D: '00 04 14 23 21 10 00',
  E: '20 00 04 24,02 12',
  F: '20 00 04,02 12',
  G: '20 10 01 03 14 24 22 12',
  H: '00 04,20 24,02 22',
  I: '00 20,10 14,04 24',
  J: '20 23 14 03',
  K: '00 04,20 02 24',
  L: '00 04 24',
  M: '04 00 11 20 24',
  N: '04 00,01 23,20 24',
  O: '10 01 03 14 23 21 10',
  P: '04 00 10 21 12 02',
  Q: '10 01 03 14 23 21 10,13 24',
  R: '04 00 10 21 12 02,12 23 24',
  S: '20 10 01 12 23 14 04',
  T: '00 20,10 14',
  U: '00 03 14 23 20',
  V: '00 02 13 14,20 22 13',
  W: '00 04 13 24 20',
  X: '00 01 12 23 24,20 21 12 03 04',
  Y: '00 01 12 21 20,12 14',
  Z: '00 20 21 03 04 24',
  0: '10 01 03 14 23 21 10,12',
  1: '01 10 14,04 24',
  2: '01 10 21 03 04 24',
  3: '00 10 21 12 23 14 04',
  4: '00 02 22,20 24',
  5: '20 00 02 12 23 14 04',
  6: '20 10 01 03 14 23 12 02',
  7: '00 20 21 12 14',
  8: '10 01 12 21 10,12 03 14 23 12',
  9: '22 12 01 10 21 23 14 04',
  '!': '00 02,04',
  '?': '01 10 21 12,14',
  '.': '04',
  ':': '01,03',
  '-': '02 22',
  '+': '02 22,11 13',
  '/': '20 21 03 04',
};

export const DOODLES = {
  heart: '31 20 10 01 02 35 62 61 50 40 31',
  smiley: '20 40 62 65 47 27 05 02 20,22,42,24 35 44',
  sun: '32 43 34 23 32,30,36,03,63,11,51,15,55',
  sparkle: '20 24,02 42,11 33,31 13',
  diamond: '20 42 24 02 20',
  arrow: '02 42,20 42 24',
};

/** "xy xy,xy" → { strokes: [[[x, y], ...], ...], w, h } */
export function parse(src) {
  const strokes = src.split(',').map((s) => s.split(' ').map((p) => [+p[0], +p[1]]));
  let w = 0;
  let h = 0;
  for (const s of strokes)
    for (const [x, y] of s) {
      w = Math.max(w, x + 1);
      h = Math.max(h, y + 1);
    }
  return { strokes, w, h };
}

/** 一行字 → 一個圖形。不認得的字元略過，空白佔兩格。 */
export function line(text, scale = 1) {
  const strokes = [];
  let x = 0;
  for (const ch of text.toUpperCase()) {
    if (ch === ' ') {
      x += 2 * scale;
      continue;
    }
    if (!GLYPHS[ch]) continue;
    const g = parse(GLYPHS[ch]);
    for (const s of g.strokes) strokes.push(s.map(([px, py]) => [x + px * scale, py * scale]));
    x += (g.w - 1) * scale + 1 + scale;
  }
  return { strokes, w: Math.max(0, x - scale), h: 4 * scale + 1 };
}

/** 筆畫經過的格點。 */
export function cells({ strokes }) {
  const out = [];
  for (const s of strokes) {
    out.push(s[0]);
    for (let i = 1; i < s.length; i++) {
      const [ax, ay] = s[i - 1];
      const [bx, by] = s[i];
      const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
      if ((bx - ax) * (by - ay) !== 0 && Math.abs(bx - ax) !== Math.abs(by - ay)) throw new Error('筆畫必須是水平、垂直或 45 度');
      for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) / n) * k, ay + ((by - ay) / n) * k]);
    }
  }
  return out;
}
