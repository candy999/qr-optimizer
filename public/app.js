import { optimize, png } from './lib/index.js';

const $ = (id) => document.getElementById(id);
const state = {
  caseMode: 'smart',
  objective: 'bytes',
  level: 'L',
};
let result = null;

// ---- 選項 ----------------------------------------------------------------

for (const group of ['caseMode', 'objective', 'level']) {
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
      update();
    }),
  );
  show();
}
for (const id of ['text', 'strategy', 'margin', 'background', 'crisp']) $(id).addEventListener('input', () => update());

const clamp = (el) => Math.max(+el.min, Math.min(+el.max, Math.round(+el.value) || 0));
const options = () => ({
  ...state,
  strategy: $('strategy').value,
  margin: clamp($('margin')),
  background: $('background').checked,
  crisp: $('crisp').checked,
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
    if (worker) worker.postMessage(job);
    else
      try {
        finish({ result: optimize(job.text, job.options) });
      } catch (error) {
        finish({ error: error.message });
      }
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
  const b = r.baseline;
  const versus = (now, before) => {
    if (now === before) return ['與標準相同', ''];
    const pct = Math.round((1 - now / before) * 100);
    return [`標準 ${fmt(before)}，${pct >= 0 ? '省' : '多'} ${Math.abs(pct)}%`, pct > 0 ? 'good' : ''];
  };
  const stats = [
    ['版本', `v${r.version}`, [`${r.size}×${r.size}，等級 ${r.level}，遮罩 ${r.mask}`]],
    ['SVG 大小', `${fmt(r.bytes)} B`, versus(r.bytes, b.bytes)],
    ['節點', fmt(r.nodes), versus(r.nodes, b.nodes)],
    ['水平段', fmt(r.metrics.hRuns), versus(r.metrics.hRuns, b.metrics.hRuns)],
    ['垂直段', fmt(r.metrics.vRuns), versus(r.metrics.vRuns, b.metrics.vRuns)],
    ['畫法', STRATEGY[r.strategy], [`可調位元 ${fmt(r.freeBits)}`]],
  ];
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
  $('note').textContent =
    r.text !== $('text').value
      ? '網址的 scheme 與網域不分大小寫，已轉成大寫以使用較省的編碼模式。'
      : state.objective !== 'standard' && !r.freeBits
        ? '這段內容剛好填滿這個版本，沒有可調的位元，只能從遮罩與畫法下手。'
        : '';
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
  const bytes = await png(result.modules, result.size, { scale: clamp($('scale')), margin, background });
  save(new Blob([bytes], { type: 'image/png' }), 'qr.png');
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
