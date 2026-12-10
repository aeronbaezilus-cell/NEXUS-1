import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');
const iconStageDir = path.join(wwwDir, 'icons');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter type 0
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const inv = 1 / (dot00 * dot11 - dot01 * dot01 || 1);
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

/**
 * Generates crisp monochrome OLED NEXUS #1 launcher icon PNGs with zero native image dependencies.
 */
function renderNexusIconPng(size, options = { transparentOuter: false }) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = size * 0.36;
  const ringHalfW = Math.max(1.2, size * 0.018);

  const ax = cx - size * 0.085;
  const ay = cy - size * 0.145;
  const bx = cx - size * 0.085;
  const by = cy + size * 0.145;
  const tx = cx + size * 0.165;
  const ty = cy;

  const subOffsets = [0.25, 0.75];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (const oy of subOffsets) {
        for (const ox of subOffsets) {
          const px = x + ox - 0.5;
          const py = y + oy - 0.5;
          const dx = px - cx;
          const dy = py - cy;
          const dist = Math.hypot(dx, dy);

          let r = 9;
          let g = 9;
          let b = 11;
          let a = options.transparentOuter ? 0 : 255;

          // Subtle inner disc glow
          if (dist <= outerR) {
            r = 18;
            g = 18;
            b = 22;
            a = 255;
          }

          // Crisp frosted monochrome outer ring
          if (Math.abs(dist - outerR) <= ringHalfW) {
            r = 228;
            g = 228;
            b = 231;
            a = 240;
          }

          // Pure white play mark
          if (pointInTriangle(px, py, ax, ay, bx, by, tx, ty)) {
            r = 250;
            g = 250;
            b = 250;
            a = 255;
          }

          rSum += r;
          gSum += g;
          bSum += b;
          aSum += a;
        }
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(rSum / 4);
      buf[idx + 1] = Math.round(gSum / 4);
      buf[idx + 2] = Math.round(bSum / 4);
      buf[idx + 3] = Math.round(aSum / 4);
    }
  }

  return encodeRgbaPng(size, size, buf);
}

function main() {
  // 1. Rebuild fresh public/symphony-no-9.html from source bundle
  execFileSync(process.execPath, [path.join(__dirname, 'build-symphony.mjs')], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  const builtHtml = path.join(rootDir, 'public/symphony-no-9.html');
  if (!fs.existsSync(builtHtml)) {
    throw new Error('Missing public/symphony-no-9.html after build-symphony.mjs');
  }

  // 2. Stage clean www/ folder for Capacitor Android
  fs.rmSync(wwwDir, { recursive: true, force: true });
  fs.mkdirSync(iconStageDir, { recursive: true });

  fs.copyFileSync(builtHtml, path.join(wwwDir, 'index.html'));

  // 3. Copy offline WASM FFmpeg core into www/ffmpeg/
  const srcFfmpeg = path.join(rootDir, 'public/ffmpeg');
  const destFfmpeg = path.join(wwwDir, 'ffmpeg');
  if (fs.existsSync(srcFfmpeg)) {
    fs.cpSync(srcFfmpeg, destFfmpeg, { recursive: true, force: true });
    const destWasm = path.join(destFfmpeg, 'ffmpeg-core.wasm');
    if (!fs.existsSync(destWasm)) {
      const partA = path.join(destFfmpeg, 'ffmpeg-core.wasm.aa');
      const partB = path.join(destFfmpeg, 'ffmpeg-core.wasm.ab');
      if (fs.existsSync(partA) && fs.existsSync(partB)) {
        try {
          fs.writeFileSync(destWasm, Buffer.concat([fs.readFileSync(partA), fs.readFileSync(partB)]));
        } catch {}
      }
    }
  }

  // 4. Generate crisp monochrome OLED icons for webview + Android mipmaps
  const iconSpecs = [
    { name: 'icon-48.png', size: 48, transparentOuter: false },
    { name: 'icon-72.png', size: 72, transparentOuter: false },
    { name: 'icon-96.png', size: 96, transparentOuter: false },
    { name: 'icon-144.png', size: 144, transparentOuter: false },
    { name: 'icon-192.png', size: 192, transparentOuter: false },
    { name: 'icon-512.png', size: 512, transparentOuter: false },
    { name: 'fg-108.png', size: 108, transparentOuter: true },
    { name: 'fg-162.png', size: 162, transparentOuter: true },
    { name: 'fg-216.png', size: 216, transparentOuter: true },
    { name: 'fg-324.png', size: 324, transparentOuter: true },
    { name: 'fg-432.png', size: 432, transparentOuter: true },
  ];

  for (const spec of iconSpecs) {
    const png = renderNexusIconPng(spec.size, { transparentOuter: spec.transparentOuter });
    fs.writeFileSync(path.join(iconStageDir, spec.name), png);
  }

  fs.copyFileSync(path.join(iconStageDir, 'icon-192.png'), path.join(wwwDir, 'favicon.png'));
  fs.copyFileSync(path.join(iconStageDir, 'icon-192.png'), path.join(wwwDir, 'apple-touch-icon.png'));

  console.log(`Staged Capacitor Android web bundle in ${wwwDir}`);
}

main();
