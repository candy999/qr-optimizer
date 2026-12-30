// 求解在背景執行緒跑，打字時畫面不會卡。
import { optimize, pixelArt, loadFont, needsFont } from './lib/index.js';

onmessage = async ({ data: { id, text, options } }) => {
  try {
    if (options.style !== 'hand') return postMessage({ id, result: optimize(text, options) });
    // 有字要寫時才下載點陣字型。
    const font = needsFont(options.message) ? await loadFont() : undefined;
    postMessage({ id, result: pixelArt(text, { ...options, font }) });
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
