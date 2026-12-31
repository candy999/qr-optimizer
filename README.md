# QR Optimizer

產生**檔案最小**、**節點最少**、或**最適合列印設備**的 QR Code。純前端、零相依、不需建置。

線上版：<https://qr.candy.moe>

每一個輸出都是完全合法的 QR Code：不犧牲任何糾錯碼字，掃描器看到的內容與糾錯能力和一般產生器的結果相同。

## 五種目標

| 目標 | 最小化什麼 | 用途 |
|---|---|---|
| 最小 SVG | SVG 檔案位元組 | 內嵌到網頁、信件、其他 QR 裡 |
| 最少節點 | 路徑上的錨點數 | 割字機、雷射、向量軟體後製 |
| 垂直連續 | 垂直方向的連續深色段數 | 熱感應出單機 |
| 水平連續 | 水平方向的連續深色段數 | 水平掃描的噴墨頭 |
| 標準 | 無（規格書的填充與遮罩） | 對照組 |

實測（等級 L，含 1 格邊界與白底）：

| 內容 | 舊版 v7 | 標準 | 最小 SVG |
|---|---|---|---|
| `https://example.com` | 2,273 B | 801 B | 658 B |
| `https://github.com/candy999/qr-optimizer` | 3,233 B | 1,509 B | 1,164 B |
| 700 個字元 | 29,866 B | 12,270 B | 9,286 B |

## 點陣排版

把一句話和幾個點陣小圖直接排進 QR 裡。**每個像素剛好是一個模組**，和碼的格子完全對齊。

資料後面的填充位元，每一個都對應矩陣上的一個模組，顏色可以直接指定。這些模組就是畫布：字與圖案的像素設成深色，其餘設成淺色，糾錯碼字照算（`lib/pixelart.js`）。和上面的最佳化一樣，預設不犧牲任何糾錯碼字。

- **文字**用 7×7 點陣字（`lib/font.js`），字形取自 [BoutiqueBitmap7x7](https://github.com/scott0107000/BoutiqueBitmap7x7)：一萬三千多個漢字，加上注音、假名、英數與標點。字型資料約 200 KB，有字要寫時才下載。
- **圖案**是 `lib/icons.js` 裡的一百多個點陣小圖（愛心、星星、皇冠、貓、糖果、雪人、蝴蝶……，不對稱的還有翻轉與旋轉版本）。先盡量放真正的圖，放不下才用小碎塊補縫。要加新的只要畫幾行 `#`。這些模組本來是沒有內容的填充位元，圖案是自由指定的，不是從原本的碼推出來的。
- 文字、圖案、彩色是三個獨立的開關：只有圖案、圖案加文字、只有文字都可以。
- 全部都是對齊格線的方塊，沒有圓角或線條。彩色時每個圖案各用一個夠深的顏色（轉成灰階後都算深色）。
- 版本自動選：從放得下內容的最小版本往上找，直到字寫得下、圖案也放得進幾個，最大到版本 13。
- **文字置中**（`spill`；網頁上預設開，函式庫預設關）：讓文字超出畫布、往整張碼的正中央靠，字也能排得更大。蓋掉的模組靠糾錯救回來，每個 RS 區塊最多弄壞「可救回碼字數」的一半，剩下一半留給髒污與折痕。這是唯一會犧牲糾錯的選項，結果的 `damaged` / `correctable` 會告訴你用了多少。
- 同一個 `seed` 永遠排出同一張；換一個數字就換一張。

```js
import { pixelArt, loadFont } from './public/lib/index.js';

const font = await loadFont(); // 瀏覽器；Node 裡用 parseFont(fs.readFileSync('public/fonts/pixel7.bin').buffer)
const r = pixelArt('https://example.com', { message: '掃我', font, icons: undefined /* [] 表示不放圖案 */, color: true, seed: 1 });
r.svg; r.modules; r.art; // art：0 一般模組、1 文字、2 以上是第幾個圖案
```

內容太長（等級 L 超過版本 13）時沒有畫布，只輸出一般的碼。開發時把樣本在瀏覽器裡畫成多種尺寸再用 jsQR 解碼，全部通過；實機與印刷請自行再測。彩色的碼靠亮度對比辨識，極少數只看單一色頻的舊掃描器可能讀不到紅色系，這時把彩色關掉。

## 怎麼做到的

1. **省位元的編碼**（`lib/encode.js`）
   用動態規劃把文字切成數字／英數／位元組三種模式中最省的組合。網址的 scheme 與網域不分大小寫，先轉成大寫就能用英數模式（每字 5.5 位元，而不是 8 位元）。位元省下來，版本可能降一級，也多出可調的位元。

2. **可調位元**（`lib/solver.js`）
   資料結束符之後的填充位元掃描器不讀，可以任意設定。Reed-Solomon 對 XOR 是線性的，所以翻轉一個填充位元，等於翻轉它自己的模組加上同區塊裡一組固定的糾錯模組。這是 [QArt](https://research.swtch.com/qart) 的觀察，這裡把目標從「像一張圖」換成「幾何上最省」。
   - 可調位元不超過 14 個時用格雷碼窮舉，結果是該遮罩下的真正最佳解。
   - 更多時先貪婪下降，再低溫退火幾輪，留最好的一次。這是啟發式，不保證最佳。
   - 8 種遮罩都試；規格書的遮罩扣分只是建議，掃描器不檢查。
   - 標準填充配每個遮罩也列入候選，所以結果不會比標準差。

3. **三種 SVG 畫法**（`lib/svg.js`），自動挑最好的
   - `stroke-h`／`stroke-v`：每個連續段是一條寬 1 的線，整張圖只有一個 `<path stroke>`。半格位移放進 `viewBox`，路徑裡全是整數；移動指令在絕對與相對之間取較短的。
   - `outline`：描出深色區域的輪廓再填色，節點就是外形的頂點，沒有接縫。

## 當成函式庫用

```js
import { optimize, png } from './public/lib/index.js';

const r = optimize('https://example.com', {
  objective: 'bytes',   // 'standard' | 'bytes' | 'nodes' | 'vertical' | 'horizontal'
  level: 'L',           // 'L' | 'M' | 'Q' | 'H'
  caseMode: 'smart',    // 'smart' | 'keep' | 'upper' | 'lower'
  strategy: 'auto',     // 'auto' | 'stroke-h' | 'stroke-v' | 'outline'
  margin: 1,
  background: true,
  crisp: true,
});

r.svg;       // SVG 字串
r.modules;   // Uint8Array，索引 y * size + x，1 為深色
r.metrics;   // { hRuns, vRuns, corners, dark }
r.baseline;  // 同一段內容的標準 QR，方便比較

const bytes = await png(r.modules, r.size, { scale: 8 }); // 1 位元索引色 PNG
```

## 開發

```sh
npm install
npm test       # 與 qrcode-generator 逐模組比對，並用 jsQR 實際解碼每一種目標
npm run dev    # http://localhost:8788
```

`public/` 就是整個網站，不需建置，部署在 Cloudflare Pages 專案 `qr-optimizer`（<https://qr.candy.moe>）。`public/_headers` 讓瀏覽器每次都重新驗證檔案，新版部署後不會新舊檔案混用。

## 限制

- 最佳化後的填充區常是整片淺色，不符合規格書對遮罩的建議（那是為了幫助老舊掃描器）。測試以 jsQR 解碼驗證；實際上線前請用你的目標設備掃過一次，若要給老舊設備掃，請用「標準」。
- 「智慧」大小寫會讓掃出來的網址顯示成 `HTTPS://EXAMPLE.COM/path`。連到的地方相同，介意外觀就選「原樣」。
- 不支援漢字（Kanji）模式與 ECI；非 ASCII 文字以 UTF-8 位元組編碼。

## 致謝

- Russ Cox 的 [QArt Codes](https://research.swtch.com/qart)
- [BoutiqueBitmap7x7](https://github.com/scott0107000/BoutiqueBitmap7x7)（《字言字語》）：中文點陣字形
- [Doodle QR](https://qr.arman.wtf/)：把畫面排進填充位元的靈感來源。這裡的排版、圖案與程式都是另外寫的。

## 授權

程式碼：[MIT](LICENSE)。

`public/fonts/pixel7.bin` 是從 BoutiqueBitmap7x7 轉出的點陣資料，沿用原字型的授權，全文在 [`public/fonts/LICENSE-BoutiqueBitmap7x7.txt`](public/fonts/LICENSE-BoutiqueBitmap7x7.txt)。重建方式見 `tools/build-font.cjs`。
