// 把 BoutiqueBitmap7x7 的字形畫成點陣，存成 public/fonts/pixel7.bin。
// 用法：node tools/build-font.cjs <BoutiqueBitmap7x7.ttf> <codepoints.json>
//   codepoints.json 是 [[碼位, 字寬（像素）], ...]，可用 fontTools 從字型的 cmap 與 hmtx 取得。
// 需要 Playwright 的 Chromium（只有重建字型資料時才用得到）。
//
// 檔案格式：'QF7' 版本 1、字數 uint32LE，接著每字 12 位元組：
//   碼位 3 位元組（LE）、字寬 1 位元組、8 列各 1 位元組（最高位元是最左邊的像素）。
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const [ttf, list] = process.argv.slice(2);
const EM = 8; // 7 像素的字加 1 像素間距
const CELL = 24; // 每格留很寬的邊，畫出界的字形不會沾到鄰居
const PAD = 8;

(async () => {
  const cps = JSON.parse(fs.readFileSync(list, 'utf8')).filter(([, adv]) => adv >= 1 && adv <= EM);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<style>@font-face{font-family:F;src:url(data:font/ttf;base64,${fs.readFileSync(ttf).toString('base64')})}</style>`);
  const glyphs = await page.evaluate(
    async ([cps, EM, CELL, PAD]) => {
      await document.fonts.load(`${EM}px F`, '中A');
      const COLS = 128;
      const canvas = document.createElement('canvas');
      canvas.width = COLS * CELL;
      canvas.height = Math.ceil(cps.length / COLS) * CELL;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000';
      ctx.font = `${EM}px F`;
      ctx.textBaseline = 'alphabetic';
      // 字身佔格子中央的 8×8：基線在第 7 列底下。
      cps.forEach(([cp], i) => ctx.fillText(String.fromCodePoint(cp), (i % COLS) * CELL + PAD, Math.floor(i / COLS) * CELL + PAD + 7));
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const out = [];
      let grey = 0;
      let outside = 0;
      cps.forEach(([cp, adv], i) => {
        const rows = [];
        let bad = false;
        for (let y = 0; y < CELL; y++) {
          let bits = 0;
          for (let x = 0; x < CELL; x++) {
            const v = data[((Math.floor(i / COLS) * CELL + y) * canvas.width + (i % COLS) * CELL + x) * 4];
            if (v > 40 && v < 215) bad = true;
            if (v < 128) {
              if (x < PAD || x >= PAD + 8 || y < PAD || y >= PAD + 8) bad = true;
              else bits |= 0x80 >> (x - PAD);
            }
          }
          if (y >= PAD && y < PAD + 8) rows.push(bits);
        }
        // 畫出格子外或不是純黑白的字形（多半是組合符號）不收。
        if (bad) outside++;
        else out.push([cp, adv, rows]);
      });
      return { out, grey, outside };
    },
    [cps, EM, CELL, PAD],
  );
  await browser.close();
  const kept = glyphs.out.filter(([, , rows]) => rows.some(Boolean));
  const buf = Buffer.alloc(8 + kept.length * 12);
  buf.write('QF7', 0, 'latin1');
  buf[3] = 1;
  buf.writeUInt32LE(kept.length, 4);
  kept.forEach(([cp, adv, rows], i) => {
    const at = 8 + i * 12;
    buf.writeUIntLE(cp, at, 3);
    buf[at + 3] = adv;
    rows.forEach((r, k) => (buf[at + 4 + k] = r));
  });
  const out = path.join(__dirname, '..', 'public', 'fonts', 'pixel7.bin');
  fs.writeFileSync(out, buf);
  console.log(`${kept.length} glyphs, ${buf.length} bytes → ${out}（略過 ${glyphs.outside} 個出界的字形）`);
})();
