// 求解在背景執行緒跑，打字時畫面不會卡。
import { optimize, handDrawn } from './lib/index.js';

onmessage = ({ data: { id, text, options } }) => {
  try {
    postMessage({ id, result: options.style === 'hand' ? handDrawn(text, options) : optimize(text, options) });
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
