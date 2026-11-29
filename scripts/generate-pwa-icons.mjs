#!/usr/bin/env node
/**
 * Generates crisp RGBA PNG PWA icons (192, 512, maskable 512, apple-touch 180)
 * using Node built-in zlib without external native binary dependencies.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function blendPixel(buf, idx, r, g, b, alpha) {
  if (alpha <= 0) return;
  const a = Math.min(1, Math.max(0, alpha));
  const inv = 1 - a;
  buf[idx] = Math.round(buf[idx] * inv + r * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * a);
  buf[idx + 3] = 255;
}

function renderIcon(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const contentScale = maskable ? 0.68 : 0.88;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      // Subtle obsidian gradient background
      const t = (x + y) / (2 * size);
      buf[idx] = Math.round(24 - t * 12);
      buf[idx + 1] = Math.round(21 - t * 10);
      buf[idx + 2] = Math.round(19 - t * 9);
      buf[idx + 3] = 255;

      // Normalized coordinates centered at (0, 0) within [-1, 1] scaled by contentScale
      const nx = (x - cx) / ((size / 2) * contentScale);
      const ny = (y - cy) / ((size / 2) * contentScale);

      // Subtle rosette outer ring
      const rDist = Math.hypot(nx, ny - 0.04);
      const ringAlpha = Math.max(0, 1 - Math.abs(rDist - 0.72) * size * 0.14) * 0.28;
      blendPixel(buf, idx, 245, 158, 11, ringAlpha);

      const innerRingAlpha = Math.max(0, 1 - Math.abs(rDist - 0.58) * size * 0.16) * 0.16;
      blendPixel(buf, idx, 251, 191, 36, innerRingAlpha);

      // Double eighth note / acoustic symbol in golden amber (#fbbf24 -> #d97706)
      // Left stem
      const dLeftStem = distToSegment(nx, ny, -0.14, -0.34, -0.14, 0.34);
      // Right stem
      const dRightStem = distToSegment(nx, ny, 0.34, -0.46, 0.34, 0.22);
      // Top beam (slanted)
      const dBeam = distToSegment(nx, ny, -0.14, -0.34, 0.34, -0.46);
      // Second inner beam
      const dBeam2 = distToSegment(nx, ny, -0.14, -0.20, 0.34, -0.32);

      // Note heads (tilted ellipses)
      const lx = (nx + 0.27) * Math.cos(-0.35) - (ny - 0.35) * Math.sin(-0.35);
      const ly = (nx + 0.27) * Math.sin(-0.35) + (ny - 0.35) * Math.cos(-0.35);
      const dLeftHead = Math.hypot(lx / 0.19, ly / 0.13);

      const rx = (nx - 0.21) * Math.cos(-0.35) - (ny - 0.23) * Math.sin(-0.35);
      const ry = (nx - 0.21) * Math.sin(-0.35) + (ny - 0.23) * Math.cos(-0.35);
      const dRightHead = Math.hypot(rx / 0.19, ry / 0.13);

      const aa = 2.4 / (size * contentScale);
      const stemRadius = 0.042;
      const beamRadius = 0.062;

      const shapes = [
        1 - (dLeftStem - stemRadius) / aa,
        1 - (dRightStem - stemRadius) / aa,
        1 - (dBeam - beamRadius) / aa,
        1 - (dBeam2 - 0.036) / aa,
        1 - (dLeftHead - 1.0) / (aa * 6),
        1 - (dRightHead - 1.0) / (aa * 6)
      ];

      const shapeAlpha = Math.max(0, Math.min(1, Math.max(...shapes)));
      if (shapeAlpha > 0) {
        const grad = Math.max(0, Math.min(1, (ny + 0.5) / 1.0));
        const r = Math.round(251 - grad * 34);
        const g = Math.round(191 - grad * 72);
        const b = Math.round(36 - grad * 30);
        blendPixel(buf, idx, r, g, b, shapeAlpha);
      }
    }
  }

  return encodePng(size, size, buf);
}

if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}

const specs = [
  { file: 'pwa-192x192.png', size: 192, maskable: false },
  { file: 'pwa-512x512.png', size: 512, maskable: false },
  { file: 'pwa-maskable-512x512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, maskable: false }
];

for (const spec of specs) {
  const png = renderIcon(spec.size, { maskable: spec.maskable });
  fs.writeFileSync(path.join(publicDir, spec.file), png);
  console.log(`✅ Generated public/${spec.file} (${png.length} bytes)`);
}
