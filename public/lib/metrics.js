// 矩陣的幾何統計，求解器的目標與介面上的數字都以這裡為準。

/** 2×2 視窗（位元：左上 1、右上 2、左下 4、右下 8）裡輪廓的轉角數。 */
export const CORNERS = Uint8Array.from({ length: 16 }, (_, w) => {
  const n = (w & 1) + ((w >> 1) & 1) + ((w >> 2) & 1) + (w >> 3);
  return n === 1 || n === 3 ? 1 : w === 6 || w === 9 ? 2 : 0;
});

/**
 * hRuns：水平連續深色段數；vRuns：垂直連續段數；corners：輪廓頂點數；dark：深色模組數。
 */
export function measure(m, size) {
  let hRuns = 0;
  let vRuns = 0;
  let corners = 0;
  let dark = 0;
  const at = (x, y) => (x >= 0 && y >= 0 && x < size && y < size ? m[y * size + x] : 0);
  for (let y = 0; y <= size; y++)
    for (let x = 0; x <= size; x++) {
      const c = at(x, y);
      if (c) {
        dark++;
        if (!at(x - 1, y)) hRuns++;
        if (!at(x, y - 1)) vRuns++;
      }
      corners += CORNERS[at(x - 1, y - 1) | (at(x, y - 1) << 1) | (at(x - 1, y) << 2) | (c << 3)];
    }
  return { hRuns, vRuns, corners, dark };
}
