import { spec } from './tables.js';
import { encode, versionClass } from './encode.js';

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
