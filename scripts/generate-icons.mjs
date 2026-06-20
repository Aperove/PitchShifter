/*
 * 生成扩展图标(纯 Node,无依赖):渐变圆角方块 + 白色「#」(升号,寓意变调)。
 * 4x 超采样抗锯齿,输出 16/32/48/128/512 的 PNG 到 icons/。
 *   运行:node scripts/generate-icons.mjs
 */
import { writeFileSync, mkdirSync } from 'fs';
import { deflateSync } from 'zlib';

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
};
const encodePNG = (w, h, rgba) => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, y * w * 4 + w * 4);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

function renderIcon(size) {
  const S = 4, W = size * S, H = size * S;
  const hi = new Float32Array(W * H * 4);
  const r = 0.22 * W;
  const top = [0x6c, 0x8c, 0xff], bot = [0x8a, 0x6c, 0xff];
  const inRounded = (x, y) => {
    const cx = Math.min(Math.max(x, r), W - r);
    const cy = Math.min(Math.max(y, r), H - r);
    const dx = x - cx, dy = y - cy;
    return (dx * dx + dy * dy) <= r * r;
  };
  const inBars = (x, y) => {
    const nx = x / W, ny = y / H, vw = 0.085, hh = 0.085;
    const v1 = Math.abs(nx - 0.40) < vw / 2 && ny > 0.24 && ny < 0.76;
    const v2 = Math.abs(nx - 0.60) < vw / 2 && ny > 0.24 && ny < 0.76;
    const h1 = Math.abs(ny - 0.40) < hh / 2 && nx > 0.24 && nx < 0.76;
    const h2 = Math.abs(ny - 0.60) < hh / 2 && nx > 0.24 && nx < 0.76;
    return v1 || v2 || h1 || h2;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      if (!inRounded(x + 0.5, y + 0.5)) { hi[idx + 3] = 0; continue; }
      const t = y / H;
      let rC = top[0] + (bot[0] - top[0]) * t;
      let gC = top[1] + (bot[1] - top[1]) * t;
      let bC = top[2] + (bot[2] - top[2]) * t;
      if (inBars(x + 0.5, y + 0.5)) { rC = 255; gC = 255; bC = 255; }
      hi[idx] = rC; hi[idx + 1] = gC; hi[idx + 2] = bC; hi[idx + 3] = 255;
    }
  }
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const i = ((y * S + sy) * W + (x * S + sx)) * 4;
        const al = hi[i + 3];
        r0 += hi[i] * al; g0 += hi[i + 1] * al; b0 += hi[i + 2] * al; a0 += al;
      }
      const o = (y * size + x) * 4;
      if (a0 > 0) { out[o] = Math.round(r0 / a0); out[o + 1] = Math.round(g0 / a0); out[o + 2] = Math.round(b0 / a0); out[o + 3] = Math.round(a0 / (S * S)); }
    }
  }
  return out;
}

mkdirSync('icons', { recursive: true });
for (const size of [16, 32, 48, 128, 512]) {
  writeFileSync(`icons/icon${size}.png`, encodePNG(size, size, renderIcon(size)));
  console.log('wrote icons/icon' + size + '.png');
}
