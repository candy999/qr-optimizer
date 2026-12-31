import { optimize, pixelArt, loadFont, needsFont, png } from './lib/index.js';

const $ = (id) => document.getElementById(id);
const state = {
  style: 'square',
  seed: 1,
  caseMode: 'smart',
  objective: 'bytes',
  level: 'L',
};
let result = null;

// ---- 選項 ----------------------------------------------------------------

for (const group of ['style', 'caseMode', 'objective', 'level']) {
  const buttons = [...$(group).querySelectorAll('button')];
  const show = () =>
    buttons.forEach((b) => {
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(b.dataset.value === state[group]));
    });
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      state[group] = b.dataset.value;
      show();
      document.querySelector('.app').dataset.style = state.style;
      update();
    }),
  );
  show();
}
document.querySelector('.app').dataset.style = state.style;
for (const id of ['text', 'strategy', 'margin', 'background', 'crisp', 'message', 'doodles', 'writing', 'color', 'spill'])
  $(id).addEventListener('input', () => update());
$('reroll').addEventListener('click', () => {
  state.seed++;
  update();
});

const clamp = (el) => Math.max(+el.min, Math.min(+el.max, Math.round(+el.value) || 0));
const options = () => ({
  ...state,
  strategy: $('strategy').value,
  margin: clamp($('margin')),
  background: $('background').checked,
  crisp: $('crisp').checked,
  message: $('writing').checked ? $('message').value : '',
  icons: $('doodles').checked ? undefined : [],
  color: $('color').checked,
  spill: $('spill').checked,
});

// ---- 計算 ----------------------------------------------------------------

// 支援模組 worker 就在背景算，否則直接在頁面上算。
let worker = null;
try {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => data.id === latest && finish(data);
  worker.onerror = () => {
    worker = null;
    update();
  };
} catch {
  worker = null;
}

let latest = 0;
let timer = 0;
function update() {
  clearTimeout(timer);
  $('preview').classList.add('busy');
  timer = setTimeout(() => {
    const job = { id: ++latest, text: $('text').value, options: options() };
    if (!job.text) return finish({ error: '請輸入內容' });
    if (worker) return worker.postMessage(job);
    const o = job.options;
    Promise.resolve(o.style === 'hand' && needsFont(o.message) ? loadFont() : undefined)
      .then((font) => (o.style === 'hand' ? pixelArt(job.text, { ...o, font }) : optimize(job.text, o)))
      .then(
        (result) => job.id === latest && finish({ result }),
        (error) => job.id === latest && finish({ error: error.message }),
      );
  }, 120);
}

const STRATEGY = { 'stroke-h': '水平線條', 'stroke-v': '垂直線條', outline: '輪廓填色' };
const fmt = (n) => n.toLocaleString('en-US');

function finish({ result: r, error }) {
  $('preview').classList.remove('busy');
  result = r ?? null;
  for (const id of ['saveSvg', 'savePng', 'copySvg']) $(id).disabled = !r;
  $('note').classList.toggle('error', !!error);
  if (!r) {
    $('note').textContent = error;
    $('preview').replaceChildren();
    $('stats').replaceChildren();
    $('encoded').textContent = '';
    return;
  }
  // SVG 是我們自己產生的：只有數字與路徑指令，使用者輸入不會進到標記裡。
  $('preview').innerHTML = r.svg;
  $('encoded').textContent = r.text;
  const stats = r.baseline ? squareStats(r) : handStats(r);
  $('stats').replaceChildren(
    ...stats.map(([label, value, [sub, cls]]) => {
      const el = document.createElement('div');
      el.className = 'stat';
      el.append(
        Object.assign(document.createElement('small'), { textContent: label }),
        Object.assign(document.createElement('b'), { textContent: value }),
        Object.assign(document.createElement('i'), { textContent: sub, className: cls ?? '' }),
      );
      return el;
    }),
  );
  const notes = [];
  if (r.text !== $('text').value) notes.push('網址的 scheme 與網域不分大小寫，已轉成大寫以使用較省的編碼模式。');
  if (r.baseline && state.objective !== 'standard' && !r.freeBits)
    notes.push('這段內容剛好填滿這個版本，沒有可調的位元，只能從遮罩與畫法下手。');
  if (!r.baseline) {
    if (!r.canvas) notes.push('內容太長，沒有空間排版。縮短內容就能寫字和放圖案。');
    else if (!r.messageFits) notes.push('字寫不下，已省略。試試更短的字，或縮短內容。');
    else if (r.skipped) notes.push(`字型裡沒有「${r.skipped}」，已略過。`);
  }
  $('note').textContent = notes.join(' ');
}

function squareStats(r) {
  const b = r.baseline;
  const versus = (now, before) => {
    if (now === before) return ['與標準相同', ''];
    const pct = Math.round((1 - now / before) * 100);
    return [`標準 ${fmt(before)}，${pct >= 0 ? '省' : '多'} ${Math.abs(pct)}%`, pct > 0 ? 'good' : ''];
  };
  return [
    ['版本', `v${r.version}`, [`${r.size}×${r.size}，等級 ${r.level}，遮罩 ${r.mask}`]],
    ['SVG 大小', `${fmt(r.bytes)} B`, versus(r.bytes, b.bytes)],
    ['節點', fmt(r.nodes), versus(r.nodes, b.nodes)],
    ['水平段', fmt(r.metrics.hRuns), versus(r.metrics.hRuns, b.metrics.hRuns)],
    ['垂直段', fmt(r.metrics.vRuns), versus(r.metrics.vRuns, b.metrics.vRuns)],
    ['畫法', STRATEGY[r.strategy], [`可調位元 ${fmt(r.freeBits)}`]],
  ];
}

function handStats(r) {
  return [
    ['版本', `v${r.version}`, [`${r.size}×${r.size}，等級 ${r.level}，遮罩 ${r.mask}`]],
    ['SVG 大小', `${fmt(r.bytes)} B`, ['點陣排版']],
    ['圖案', fmt(r.icons), [r.canvas ? '每個像素就是一個模組' : '沒有畫布']],
    r.damaged
      ? ['糾錯', `用掉 ${r.damaged}/${r.correctable}`, ['文字蓋掉的碼字，其餘留給髒污']]
      : ['糾錯', '完整', ['沒有犧牲任何碼字']],
  ];
}

// ---- 匯出 ----------------------------------------------------------------

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('saveSvg').addEventListener('click', () => result && save(new Blob([result.svg], { type: 'image/svg+xml' }), 'qr.svg'));
$('savePng').addEventListener('click', async () => {
  if (!result) return;
  const { margin, background } = options();
  const scale = clamp($('scale'));
  if (result.baseline) {
    const bytes = await png(result.modules, result.size, { scale, margin, background });
    return save(new Blob([bytes], { type: 'image/png' }), 'qr.png');
  }
  // 圓點不是方格，交給瀏覽器把 SVG 畫成點陣圖。
  const image = new Image();
  image.src = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml' }));
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (result.size + margin * 2) * scale;
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(image.src);
  canvas.toBlob((blob) => save(blob, 'qr.png'), 'image/png');
});
$('copySvg').addEventListener('click', async () => {
  if (!result) return;
  const button = $('copySvg');
  try {
    await navigator.clipboard.writeText(result.svg);
    button.textContent = '已複製';
  } catch {
    button.textContent = '無法複製';
  }
  setTimeout(() => (button.textContent = '複製 SVG'), 1200);
});

update();
