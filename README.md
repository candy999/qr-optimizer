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

## 手繪排版

另一種風格：把一句話和幾個塗鴉排進 QR 裡，整張碼用麥克筆的筆觸畫出來。

資料後面的填充位元，每一個都對應矩陣上的一個模組，顏色可以直接指定。這些模組就是畫布：字與塗鴉經過的設成深色，其餘設成淺色，糾錯碼字照算（`lib/hand.js`）。和上面的最佳化一樣，不犧牲任何糾錯碼字。

- **中文字**用 7×7 點陣字（`lib/font.js`），字形取自 [BoutiqueBitmap7x7](https://github.com/scott0107000/BoutiqueBitmap7x7)：一萬三千多個漢字，加上注音、假名與標點。一個像素就是一個模組。字型資料約 200 KB，訊息裡有中文時才下載。
- **純英數**的訊息用筆畫字（`lib/ink.js`）：畫在模組中心構成的格點上，筆畫只走水平、垂直與 45 度。可寫 A–Z、0–9 與 `!?.:-+/`。
- 版本自動選：從放得下內容的最小版本往上找，直到字寫得下，最大到版本 13。版本 1–5 只有一個 RS 區塊，畫布是一整片；更大的版本碼字交錯擺放，排版只用四周都可控的位置。
- 同一個 `seed` 永遠畫出同一張；換一個數字就換一張。

```js
import { handDrawn, loadFont } from './public/lib/index.js';

handDrawn('https://example.com', { message: 'SCAN ME', seed: 1 }).svg;

const font = await loadFont(); // 瀏覽器；Node 裡用 parseFont(fs.readFileSync('public/fonts/pixel7.bin').buffer)
handDrawn('https://example.com', { message: '掃我', font }).svg;
```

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
- 手繪風格的筆觸是圓的，比方塊難掃一點。開發時把 600 多張樣本（含中文與版本 13）在瀏覽器裡畫成多種尺寸再用 jsQR 解碼，全部通過；這項檢查需要瀏覽器，不在 `npm test` 裡。

## 致謝

- Russ Cox 的 [QArt Codes](https://research.swtch.com/qart)
- [BoutiqueBitmap7x7](https://github.com/scott0107000/BoutiqueBitmap7x7)（《字言字語》）：中文點陣字形
- [Doodle QR](https://qr.arman.wtf/)：手繪風格與「把同一招用在別的目標上」的靈感來源。這裡的排版引擎、字型與塗鴉都是重新寫的

## 授權

程式碼：[MIT](LICENSE)。

`public/fonts/pixel7.bin` 是從 BoutiqueBitmap7x7 轉出的點陣資料，沿用原字型的授權，全文在 [`public/fonts/LICENSE-BoutiqueBitmap7x7.txt`](public/fonts/LICENSE-BoutiqueBitmap7x7.txt)。重建方式見 `tools/build-font.cjs`。
