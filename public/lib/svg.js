// 矩陣 → SVG。三種畫法，各自回報位元組數與節點數。
//
//   stroke-h  每個水平連續段是一條寬 1 的線，整張圖一個 <path>。通常最小。
//   stroke-v  同上，改成垂直連續段。
//   outline   描出深色區域的輪廓再填色。沒有接縫，節點是真正的外形頂點。

const num = (v) => String(v).replace(/^(-?)0\./, '$1.');
/** 兩個數字接在一起：負號本身就是分隔，否則補空白。 */
const pair = (a, b) => num(a) + (b < 0 ? '' : ' ') + num(b);
const shorter = (a, b) => (b.length < a.length ? b : a);

function strokes(m, size, vertical) {
  // 垂直畫法把座標轉置後共用同一段程式。
  const at = vertical ? (a, b) => m[a * size + b] : (a, b) => m[b * size + a];
  let d = '';
  let nodes = 0;
  let px = 0;
  let py = 0;
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      if (!at(col, row)) continue;
      let len = 1;
      while (col + len < size && at(col + len, row)) len++;
      const [x, y] = vertical ? [row, col] : [col, row];
      const abs = 'M' + pair(x, y);
      d += nodes ? shorter(abs, 'm' + pair(x - px, y - py)) : abs;
      d += (vertical ? 'v' : 'h') + len;
      px = vertical ? x : x + len;
      py = vertical ? y + len : y;
      nodes += 2;
      col += len;
    }
  return { d, nodes };
}

export function outline(m, size) {
  const V = size + 1;
  const at = (x, y) => (x >= 0 && y >= 0 && x < size && y < size ? m[y * size + x] : 0);
  // 有向邊，深色永遠在行進方向右側。每個頂點最多兩條出邊（兩個模組只碰一角時）。
  const out = new Int32Array(V * V * 2).fill(-1);
  const add = (x0, y0, x1, y1) => {
    const p = (y0 * V + x0) * 2;
    out[out[p] < 0 ? p : p + 1] = y1 * V + x1;
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  let d = '';
  let nodes = 0;
  let px = 0;
  let py = 0;
  for (let start = 0; start < V * V; start++) {
    while (out[start * 2] >= 0 || out[start * 2 + 1] >= 0) {
      // 走一圈，把同方向的邊併成一段。
      const pts = [];
      let cur = start;
      let dir = -1;
      do {
        const p = cur * 2;
        let slot = out[p] >= 0 ? p : p + 1;
        // 兩個模組只碰一角時有兩條出邊：一律右轉，讓兩塊各自成圈。
        if (out[p] >= 0 && out[p + 1] >= 0 && dir >= 0 && dirOf(cur, out[p], V) !== (dir + 1) % 4) slot = p + 1;
        const next = out[slot];
        out[slot] = -1;
        const nd = dirOf(cur, next, V);
        if (nd !== dir) pts.push(cur);
        dir = nd;
        cur = next;
      } while (cur !== start);
      // 起點是這一圈最左上的頂點，必然是轉角。
      const x0 = pts[0] % V;
      const y0 = Math.floor(pts[0] / V);
      const abs = 'M' + pair(x0, y0);
      d += nodes ? shorter(abs, 'm' + pair(x0 - px, y0 - py)) : abs;
      // 最後一段由 z 補上，不必寫出來。
      for (let i = 1; i < pts.length; i++) {
        const dx = (pts[i] % V) - (pts[i - 1] % V);
        const dy = Math.floor(pts[i] / V) - Math.floor(pts[i - 1] / V);
        d += dx ? 'h' + dx : 'v' + dy;
      }
      d += 'z';
      nodes += pts.length;
      px = x0;
      py = y0;
    }
  }
  return { d, nodes };
}
const dirOf = (a, b, V) => (b === a + 1 ? 0 : b === a + V ? 1 : b === a - 1 ? 2 : 3);

export const STRATEGIES = ['stroke-h', 'stroke-v', 'outline'];

/**
 * @param {{strategy: string, margin?: number, background?: boolean, crisp?: boolean}} o
 * @returns {{svg: string, bytes: number, nodes: number, strategy: string}}
 */
export function render(m, size, { strategy, margin = 1, background = true, crisp = true }) {
  const full = size + margin * 2;
  // 線條畫法的座標是線的中心，差的半格放進 viewBox，路徑裡就都是整數。
  const ox = -margin - (strategy === 'stroke-v' ? 0.5 : 0);
  const oy = -margin - (strategy === 'stroke-h' ? 0.5 : 0);
  const { d, nodes } =
    strategy === 'outline' ? outline(m, size) : strokes(m, size, strategy === 'stroke-v');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(ox)} ${num(oy)} ${full} ${full}"`;
  if (crisp) svg += ' shape-rendering="crispEdges"';
  svg += '>';
  if (background) svg += `<path fill="#fff" d="M${pair(ox, oy)}h${full}v${full}h-${full}z"/>`;
  svg += strategy === 'outline' ? `<path d="${d}"/>` : `<path stroke="#000" d="${d}"/>`;
  svg += '</svg>';
  return { svg, bytes: svg.length, nodes, strategy };
}
