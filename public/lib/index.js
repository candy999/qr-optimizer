// 對外的入口：文字 + 目標 → 最省的 QR。

import { LEVELS, spec } from './tables.js';
import { applyCase, encode, versionClass } from './encode.js';
import { layout, stream, place, penalty } from './matrix.js';
import { problem, solveMask, rng } from './solver.js';
import { measure } from './metrics.js';
import { render, STRATEGIES } from './svg.js';

export { png } from './png.js';
export { render, STRATEGIES, measure, LEVELS };

export const OBJECTIVES = ['standard', 'bytes', 'nodes', 'vertical', 'horizontal'];

/** 選得下這段文字的最小版本。 */
export function fit(text, level, { minVersion = 1, segmentation } = {}) {
  const tried = [];
  for (let version = minVersion; version <= 40; version++) {
    const cls = versionClass(version);
    if (tried[cls] === undefined) {
      // 一段的字數超過這一級的字數欄位，表示這一級的版本本來就放不下。
      try {
        tried[cls] = encode(text, cls, segmentation);
      } catch {
        tried[cls] = null;
      }
    }
    if (tried[cls] && tried[cls].bits.length <= spec(version, level).data * 8) return { version, ...tried[cls] };
  }
  throw new Error('文字太長，QR Code 放不下');
}

/** 規格書的填充方式：結束符、補齊到位元組，再輪流填 0xEC 與 0x11。 */
export function standardData(bits, version, level) {
  const { data } = spec(version, level);
  const out = new Uint8Array(data);
  bits.forEach((bit, i) => {
    if (bit) out[i >> 3] |= 0x80 >> (i & 7);
  });
  for (let i = Math.ceil((Math.min(bits.length + 4, data * 8)) / 8), k = 0; i < data; i++, k++) out[i] = k % 2 ? 0x11 : 0xec;
  return out;
}

const WEIGHTS = { 'stroke-h': { h: 1 }, 'stroke-v': { v: 1 }, outline: { c: 1 } };

/**
 * @param {string} text
 * @param {object} o
 * @param {'L'|'M'|'Q'|'H'} [o.level]
 * @param {'keep'|'smart'|'upper'|'lower'} [o.caseMode]
 * @param {'standard'|'bytes'|'nodes'|'vertical'|'horizontal'} [o.objective]
 *   standard：規格書的填充與遮罩；bytes：SVG 位元組最少；nodes：SVG 節點最少；
 *   vertical：垂直連續段最少（熱感應出單機）；horizontal：水平連續段最少（水平噴墨）。
 * @param {'auto'|'stroke-h'|'stroke-v'|'outline'} [o.strategy] SVG 畫法
 * @param {number} [o.mask] 只用這個遮罩
 */
export function optimize(text, o = {}) {
  const {
    level = 'L',
    caseMode = 'smart',
    objective = 'bytes',
    strategy = 'auto',
    margin = 1,
    background = true,
    crisp = true,
    minVersion = 1,
    segmentation,
    mask,
    effort = 1,
    seed = 1,
  } = o;
  const final = applyCase(text, caseMode);
  const { version, bits, segments } = fit(final, level, { minVersion, segmentation });
  const { size } = layout(version);
  const masks = mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask];
  const draw = { margin, background, crisp };

  // 這個目標下可用的畫法。
  const allowed =
    strategy !== 'auto'
      ? [strategy]
      : objective === 'vertical'
        ? ['stroke-v']
        : objective === 'horizontal'
          ? ['stroke-h']
          : STRATEGIES;
  /** 一個矩陣在這個目標下最好的畫法與分數（越小越好）。 */
  const judge = (modules, source, m) => {
    const metrics = measure(modules, size);
    let best;
    for (const s of allowed) {
      const r = render(modules, size, { ...draw, strategy: s });
      const score =
        objective === 'nodes'
          ? [r.nodes, r.bytes]
          : objective === 'vertical'
            ? [metrics.vRuns, r.bytes]
            : objective === 'horizontal'
              ? [metrics.hRuns, r.bytes]
              : [r.bytes, r.nodes];
      if (!best || less(score, best.score)) best = { ...r, score };
    }
    return { ...best, modules, metrics, mask: m, source };
  };

  // 基準：規格書的作法。
  const padded = stream(standardData(bits, version, level), version, level);
  const plain = masks.map((m) => place(padded, version, level, m));
  let std = 0;
  plain.forEach((p, i) => {
    if (penalty(p, size) < penalty(plain[std], size)) std = i;
  });
  const baseline = judge(plain[std], 'standard', masks[std]);

  let best = baseline;
  let freeBits = 0;
  if (objective !== 'standard') {
    const prob = problem(version, level, bits);
    freeBits = prob.freeBits;
    const rand = rng(seed);
    // 標準填充配上每個遮罩也列入候選，所以結果不會比基準差。
    plain.forEach((p, i) => {
      const c = judge(p, 'standard', masks[i]);
      if (less(c.score, best.score)) best = c;
    });
    const goals =
      objective === 'vertical' ? [{ v: 1 }] : objective === 'horizontal' ? [{ h: 1 }] : allowed.map((s) => WEIGHTS[s]);
    for (const goal of goals)
      for (const m of masks) {
        const { modules } = solveMask(prob, m, goal, { rand, effort });
        const c = judge(modules, 'solver', m);
        if (less(c.score, best.score)) best = c;
      }
  }
  const strip = ({ score, ...rest }) => rest;
  return {
    text: final,
    version,
    level,
    size,
    segments,
    freeBits,
    dataBits: bits.length,
    capacityBits: spec(version, level).data * 8,
    ...strip(best),
    baseline: strip(baseline),
  };
}

const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
