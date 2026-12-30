// 矩陣 → 1 位元索引色 PNG。壓縮用瀏覽器與 Node 內建的 CompressionStream。

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (b) => {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const buf = new Uint8Array(data.length + 12);
  const view = new DataView(buf.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i);
  buf.set(data, 8);
  view.setUint32(8 + data.length, crc32(buf.subarray(4, 8 + data.length)));
  return buf;
}

/** @returns {Promise<Uint8Array>} */
export async function png(m, size, { scale = 8, margin = 1, background = true } = {}) {
  const full = (size + margin * 2) * scale;
  const rowBytes = Math.ceil(full / 8);
  const raw = new Uint8Array(full * (1 + rowBytes));
  for (let y = 0; y < full; y++) {
    const r = Math.floor(y / scale) - margin;
    if (r < 0 || r >= size) continue;
    const row = y * (1 + rowBytes) + 1;
    for (let x = 0; x < full; x++) {
      const c = Math.floor(x / scale) - margin;
      if (c >= 0 && c < size && m[r * size + c]) raw[row + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const zipped = new Uint8Array(
    await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer(),
  );
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, full);
  view.setUint32(4, full);
  head[8] = 1; // 位元深度
  head[9] = 3; // 索引色
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk('IHDR', head),
    chunk('PLTE', Uint8Array.of(255, 255, 255, 0, 0, 0)),
  ];
  if (!background) parts.push(chunk('tRNS', Uint8Array.of(0)));
  parts.push(chunk('IDAT', zipped), chunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
}
