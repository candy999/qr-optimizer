// 點陣圖案。一個 # 就是一個深色模組，和 QR 的格子完全對齊。

const ART = {
  heart: `
.##.##.
#######
#######
.#####.
..###..
...#...`,
  star: `
...#...
..###..
#######
.#####.
..###..
.##.##.
#.....#`,
  smile: `
.#####.
#.....#
#.#.#.#
#.....#
#.#.#.#
#..#..#
.#####.`,
  cat: `
#.....#
##...##
#######
##.#.##
#######
.#####.`,
  sun: `
...#...
.#...#.
..###..
#.###.#
..###..
.#...#.
...#...`,
  crown: `
#..#..#
##.#.##
#######
#######`,
  cup: `
.#.#...
#####..
######.
#####.#
######.
.###...`,
  arrow: `
....#..
.....#.
#######
.....#.
....#..`,
  check: `
......#
.....#.
#...#..
.#.#...
..#....`,
  diamond: `
..#..
.###.
#####
.###.
..#..`,
  sparkle: `
..#..
..#..
##.##
..#..
..#..`,
};

export const ICON_NAMES = Object.keys(ART);

/** @returns {{cells: number[][], w: number, h: number}} */
export function icon(name) {
  const rows = ART[name].trim().split('\n');
  const cells = [];
  rows.forEach((row, y) => [...row].forEach((c, x) => c === '#' && cells.push([x, y])));
  return { cells, w: rows[0].length, h: rows.length };
}
