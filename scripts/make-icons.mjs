#!/usr/bin/env node
/**
 * Zero-dependency raster asset generator for Freebie Radar.
 * Draws the radar mark, maskable icon and Open Graph card straight to PNG
 * with a tiny software rasteriser + built-in zlib. No native libraries needed.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_ICONS = path.join(ROOT, 'public/icons');
mkdirSync(OUT_ICONS, { recursive: true });

const PAPER = [241, 236, 223];
const INK = [18, 19, 20];
const ORANGE = [255, 90, 31];
const LIME = [216, 242, 75];
const COBALT = [36, 66, 238];

/* ─────────────────────────── PNG encoding ─────────────────────────── */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed), 0);
  return Buffer.concat([len, typed, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ─────────────────────────── canvas helpers ───────────────────────── */

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

function createCanvas(width, height, bg = null) {
  const rgba = new Uint8Array(width * height * 4);
  const canvas = { width, height, rgba, scale: width / 512, ox: 0, oy: 0, designW: 512, designH: 512 };
  if (bg) fillRect(canvas, 0, 0, width, height, bg);
  return canvas;
}

function blend(canvas, x, y, color, coverage) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height || coverage <= 0) return;
  const a = clamp(coverage * ((color[3] ?? 255) / 255));
  if (a <= 0) return;
  const i = (y * canvas.width + x) * 4;
  const dst = canvas.rgba;
  const da = dst[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  for (let c = 0; c < 3; c += 1) {
    dst[i + c] = Math.round((color[c] * a + dst[i + c] * da * (1 - a)) / outA);
  }
  dst[i + 3] = Math.round(outA * 255);
}

/** Run a shader over a bounding box in the canvas' logical coordinate space. */
function raster(canvas, x0, y0, x1, y1, shader) {
  const { scale, width, height, ox, oy } = canvas;
  const px0 = Math.max(0, Math.floor((x0 - 2) * scale + ox));
  const py0 = Math.max(0, Math.floor((y0 - 2) * scale + oy));
  const px1 = Math.min(width - 1, Math.ceil((x1 + 2) * scale + ox));
  const py1 = Math.min(height - 1, Math.ceil((y1 + 2) * scale + oy));
  const inv = 1 / scale;
  for (let py = py0; py <= py1; py += 1) {
    const y = (py + 0.5 - oy) * inv;
    for (let px = px0; px <= px1; px += 1) {
      const x = (px + 0.5 - ox) * inv;
      const result = shader(x, y);
      if (!result) continue;
      // coverage relative to one physical pixel
      const cov = clamp(result[1] * inv + 0.5);
      blend(canvas, px, py, result[0], cov);
    }
  }
}

function fillRect(canvas, x, y, w, h, color) {
  fillRoundRect(canvas, x, y, w, h, 0, color);
}

function fillRoundRect(canvas, x, y, w, h, r, color) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hw = w / 2;
  const hh = h / 2;
  raster(canvas, x, y, x + w, y + h, (px, py) => {
    const qx = Math.abs(px - cx) - (hw - r);
    const qy = Math.abs(py - cy) - (hh - r);
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    const inside = Math.min(Math.max(qx, qy), 0);
    const sd = outside + inside - r;
    return [color, -sd];
  });
}

function fillCircle(canvas, cx, cy, r, color) {
  raster(canvas, cx - r, cy - r, cx + r, cy + r, (x, y) => [color, r - Math.hypot(x - cx, y - cy)]);
}

function strokeCircle(canvas, cx, cy, r, width, color) {
  const half = width / 2;
  raster(canvas, cx - r - half, cy - r - half, cx + r + half, cy + r + half, (x, y) => [color, half - Math.abs(Math.hypot(x - cx, y - cy) - r)]);
}

function strokeLine(canvas, x1, y1, x2, y2, width, color) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  const half = width / 2;
  raster(canvas, Math.min(x1, x2) - half, Math.min(y1, y2) - half, Math.max(x1, x2) + half, Math.max(y1, y2) + half, (x, y) => {
    const t = clamp(((x - x1) * dx + (y - y1) * dy) / len2);
    const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
    return [color, half - d];
  });
}

/** Fading radar sweep wedge, angle measured clockwise from 12 o'clock (degrees). */
function sweepWedge(canvas, cx, cy, radius, angle, spread, color, opacity = 0.95) {
  const rad = (angle * Math.PI) / 180;
  raster(canvas, cx - radius, cy - radius, cx + radius, cy + radius, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > radius) return null;
    // angle clockwise from north
    const a = Math.atan2(dx, -dy);
    let diff = rad - a;
    while (diff < 0) diff += Math.PI * 2;
    while (diff > Math.PI * 2) diff -= Math.PI * 2;
    if (diff > spread) return null;
    const fade = (1 - diff / spread) ** 1.4;
    const edge = clamp((radius - dist) / 2);
    return [[color[0], color[1], color[2], Math.round(255 * opacity * fade * edge)], 1];
  });
}

/** Draw the radar glyph in logical coordinates. */
function drawRadar(canvas, { cx = 256, cy = 256, radius = 170, sweepAngle = 52 }) {
  fillCircle(canvas, cx, cy, radius, INK);
  sweepWedge(canvas, cx, cy, radius * 0.98, sweepAngle, (56 * Math.PI) / 180, ORANGE, 0.95);
  const paperA = (alpha) => [PAPER[0], PAPER[1], PAPER[2], Math.round(alpha * 255)];
  const ringW = radius * 0.028;
  strokeCircle(canvas, cx, cy, radius, radius * 0.05, PAPER);
  strokeCircle(canvas, cx, cy, radius * 0.72, ringW * 1.1, paperA(0.55));
  strokeCircle(canvas, cx, cy, radius * 0.46, ringW, paperA(0.42));
  strokeCircle(canvas, cx, cy, radius * 0.22, ringW, paperA(0.32));
  strokeLine(canvas, cx - radius + 4, cy, cx + radius - 4, cy, ringW * 0.7, paperA(0.2));
  strokeLine(canvas, cx, cy - radius + 4, cx, cy + radius - 4, ringW * 0.7, paperA(0.2));
  // Sweep hand
  const rad = (sweepAngle * Math.PI) / 180;
  strokeLine(canvas, cx, cy, cx + Math.sin(rad) * radius * 0.965, cy - Math.cos(rad) * radius * 0.965, radius * 0.045, ORANGE);
  // Blips
  const blip = (angle, dist, r, color, ring = true) => {
    const a = (angle * Math.PI) / 180;
    const bx = cx + Math.sin(a) * radius * dist;
    const by = cy - Math.cos(a) * radius * dist;
    if (ring) strokeCircle(canvas, bx, by, r * 1.85, r * 0.34, [color[0], color[1], color[2], 150]);
    fillCircle(canvas, bx, by, r, color);
  };
  blip(108, 0.58, radius * 0.085, LIME, true);
  blip(248, 0.36, radius * 0.06, PAPER, false);
  blip(318, 0.62, radius * 0.052, LIME, false);
  fillCircle(canvas, cx, cy, radius * 0.062, LIME);
  strokeCircle(canvas, cx, cy, radius * 0.062, radius * 0.02, INK);
}

/* ─────────────────────────── bitmap type ─────────────────────────── */

const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00000', '00100'],
  ',': ['00000', '00000', '00000', '00000', '00000', '00100', '01000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00001', '00010', '00100', '01000', '10000', '10000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  "'": ['00100', '00100', '00000', '00000', '00000', '00000', '00000'],
  '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
  '*': ['00000', '00100', '01110', '11111', '01110', '00100', '00000'],
  '@': ['01110', '10001', '10111', '10101', '10111', '10000', '01110'],
  '>': ['01000', '00100', '00010', '00001', '00010', '00100', '01000'],
};

function measureText(text, scale) {
  return text.length * 6 * scale - scale;
}

function drawText(canvas, text, x, y, scale, color, { shadow = null, tracking = 0 } = {}) {
  const upper = text.toUpperCase();
  let cursor = x;
  const cell = scale + tracking;
  for (const ch of upper) {
    const glyph = FONT[ch];
    if (!glyph) {
      cursor += cell * 6;
      continue;
    }
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        if (glyph[row][col] !== '1') continue;
        const gx = cursor + col * cell;
        const gy = y + row * cell;
        if (shadow) fillRect(canvas, gx + shadow.ox, gy + shadow.oy, cell, cell, shadow.color);
        fillRect(canvas, gx, gy, cell, cell, color);
      }
    }
    cursor += cell * 6;
  }
  return cursor - x;
}

/* ─────────────────────────── asset recipes ────────────────────────── */

function makeStandardIcon(size, rounded = true) {
  const canvas = createCanvas(size, size, null);
  const s = size / 512;
  canvas.scale = s;
  canvas.ox = 0;
  canvas.oy = 0;
  if (rounded) {
    fillRoundRect(canvas, 0, 0, 512, 512, 112, ORANGE);
  } else {
    fillRect(canvas, 0, 0, 512, 512, ORANGE);
  }
  // small corner tick marks for a plotted-map feel
  strokeLine(canvas, 64, 96, 64, 64, 9, INK);
  strokeLine(canvas, 64, 64, 96, 64, 9, INK);
  strokeLine(canvas, 448, 96, 448, 64, 9, INK);
  strokeLine(canvas, 448, 64, 416, 64, 9, INK);
  strokeLine(canvas, 64, 416, 64, 448, 9, INK);
  strokeLine(canvas, 64, 448, 96, 448, 9, INK);
  strokeLine(canvas, 448, 416, 448, 448, 9, INK);
  strokeLine(canvas, 448, 448, 416, 448, 9, INK);
  drawRadar(canvas, { cx: 256, cy: 256, radius: 174, sweepAngle: 46 });
  return encodePng(size, size, canvas.rgba);
}

function makeMaskableIcon(size = 512) {
  const canvas = createCanvas(size, size, null);
  canvas.scale = size / 512;
  canvas.ox = 0;
  canvas.oy = 0;
  fillRect(canvas, 0, 0, 512, 512, INK);
  fillCircle(canvas, 256, 256, 196, ORANGE);
  // cut an ink radar disc into the orange roundel, sized inside the 80% safe zone
  drawRadar(canvas, { cx: 256, cy: 256, radius: 148, sweepAngle: 40 });
  strokeCircle(canvas, 256, 256, 176, 10, INK);
  return encodePng(size, size, canvas.rgba);
}

function makeOgImage() {
  const W = 1200;
  const H = 630;
  const canvas = createCanvas(W, H, null);
  // Logical space uses physical pixels 1:1
  canvas.scale = 1;
  canvas.ox = 0;
  canvas.oy = 0;
  canvas.width = W;
  canvas.height = H;
  fillRect(canvas, 0, 0, W, H, PAPER);
  // faint plot grid
  for (let x = 0; x <= W; x += 60) fillRect(canvas, x, 0, 1, H, [18, 19, 20, 18]);
  for (let y = 0; y <= H; y += 60) fillRect(canvas, 0, y, W, 1, [18, 19, 20, 18]);
  // radar composition on the left
  fillCircle(canvas, 290, 300, 232, LIME);
  fillCircle(canvas, 262, 300, 208, ORANGE);
  drawRadar(canvas, { cx: 250, cy: 298, radius: 190, sweepAngle: 44 });
  strokeCircle(canvas, 250, 298, 202, 10, INK);
  // top tag
  fillRoundRect(canvas, 54, 34, 500, 38, 19, INK);
  drawText(canvas, 'FOSS * ZERO ADS * OPEN DATA', 72, 46, 3, LIME);
  // headline
  drawText(canvas, 'FREEBIE', 560, 112, 15, INK, { shadow: { ox: 6, oy: 6, color: ORANGE } });
  drawText(canvas, 'RADAR', 560, 248, 15, ORANGE, { shadow: { ox: 6, oy: 6, color: INK } });
  fillRect(canvas, 560, 372, 580, 10, INK);
  drawText(canvas, 'FREE GAMES, SPOTTED', 560, 404, 4, INK);
  drawText(canvas, 'BEFORE THEY VANISH.', 560, 448, 4, INK);
  drawText(canvas, 'EPIC + STEAM + GOG + ITCH + MORE', 560, 512, 2.4, [90, 86, 74]);
  // bottom bar
  fillRect(canvas, 0, 574, W, 56, INK);
  drawText(canvas, 'BIPOLAR703.GITHUB.IO/FREEBIE-RADAR', 54, 592, 2.6, LIME);
  drawText(canvas, 'MIT', 1070, 592, 2.6, ORANGE);
  return encodePng(W, H, canvas.rgba);
}

/* ─────────────────────────── write files ──────────────────────────── */

writeFileSync(path.join(OUT_ICONS, 'icon-192.png'), makeStandardIcon(192));
writeFileSync(path.join(OUT_ICONS, 'icon-512.png'), makeStandardIcon(512));
writeFileSync(path.join(OUT_ICONS, 'apple-touch-icon.png'), makeStandardIcon(180, false));
writeFileSync(path.join(OUT_ICONS, 'icon-maskable-512.png'), makeMaskableIcon(512));
writeFileSync(path.join(ROOT, 'public/og.png'), makeOgImage());

console.log('[icons] wrote icon-192.png, icon-512.png, apple-touch-icon.png, icon-maskable-512.png, og.png');
