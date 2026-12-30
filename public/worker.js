// 求解在背景執行緒跑，打字時畫面不會卡。
import { optimize, handDrawn, loadFont, needsFont } from './lib/index.js';

onmessage = async ({ data: { id, text, options } }) => {
  try {
    if (options.style !== 'hand') return postMessage({ id, result: optimize(text, options) });
    // 訊息裡有中文時才下載點陣字型。
    const font = needsFont(options.message) ? await loadFont() : undefined;
    postMessage({ id, result: handDrawn(text, { ...options, font }) });
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
