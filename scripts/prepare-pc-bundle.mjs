import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pcDistDir = path.join(rootDir, 'pc-dist');
const appDir = path.join(pcDistDir, 'app');
const portableDir = path.join(pcDistDir, 'portable');

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(pngBuffer) {
  const sig = '89504e470d0a1a0a';
  if (pngBuffer.subarray(0, 8).toString('hex') !== sig) {
    throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = pngBuffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const rgba = Buffer.alloc(width * height * 4);
  const prevRow = Buffer.alloc(stride);
  const currRow = Buffer.alloc(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filterType = raw[rowStart];
    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + 1 + i];
      const a = i >= bpp ? currRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      let val = x;
      if (filterType === 1) val = (x + a) & 0xff;
      else if (filterType === 2) val = (x + b) & 0xff;
      else if (filterType === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) val = (x + paethPredictor(a, b, c)) & 0xff;
      currRow[i] = val;
    }
    currRow.copy(prevRow);

    for (let x = 0; x < width; x++) {
      const srcIdx = x * bpp;
      const dstIdx = (y * width + x) * 4;
      rgba[dstIdx] = currRow[srcIdx];
      rgba[dstIdx + 1] = currRow[srcIdx + 1];
      rgba[dstIdx + 2] = currRow[srcIdx + 2];
      rgba[dstIdx + 3] = bpp === 4 ? currRow[srcIdx + 3] : 255;
    }
  }

  return { width, height, rgba };
}

function resizeRgbaBox(src, targetSize) {
  const dst = Buffer.alloc(targetSize * targetSize * 4);
  const scaleX = src.width / targetSize;
  const scaleY = src.height / targetSize;

  for (let ty = 0; ty < targetSize; ty++) {
    const sy0 = Math.floor(ty * scaleY);
    const sy1 = Math.min(src.height, Math.max(sy0 + 1, Math.floor((ty + 1) * scaleY)));
    for (let tx = 0; tx < targetSize; tx++) {
      const sx0 = Math.floor(tx * scaleX);
      const sx1 = Math.min(src.width, Math.max(sx0 + 1, Math.floor((tx + 1) * scaleX)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * src.width + sx) * 4;
          r += src.rgba[i];
          g += src.rgba[i + 1];
          b += src.rgba[i + 2];
          a += src.rgba[i + 3];
          count++;
        }
      }
      const di = (ty * targetSize + tx) * 4;
      dst[di] = Math.round(r / count);
      dst[di + 1] = Math.round(g / count);
      dst[di + 2] = Math.round(b / count);
      dst[di + 3] = Math.round(a / count);
    }
  }
  return dst;
}

function encodeBmpDibEntry(size, rgba) {
  const dibHeader = Buffer.alloc(40);
  dibHeader.writeUInt32LE(40, 0); // biSize
  dibHeader.writeInt32LE(size, 4); // biWidth
  dibHeader.writeInt32LE(size * 2, 8); // biHeight (color + AND mask)
  dibHeader.writeUInt16LE(1, 12); // biPlanes
  dibHeader.writeUInt16LE(32, 14); // biBitCount
  dibHeader.writeUInt32LE(0, 16); // BI_RGB
  dibHeader.writeUInt32LE(size * size * 4, 20); // biSizeImage

  const pixelBytes = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y; // bottom-up DIB
    for (let x = 0; x < size; x++) {
      const si = (srcY * size + x) * 4;
      const di = (y * size + x) * 4;
      pixelBytes[di] = rgba[si + 2]; // B
      pixelBytes[di + 1] = rgba[si + 1]; // G
      pixelBytes[di + 2] = rgba[si]; // R
      pixelBytes[di + 3] = rgba[si + 3]; // A
    }
  }

  const andRowBytes = Math.ceil(size / 32) * 4;
  const andMask = Buffer.alloc(andRowBytes * size, 0);
  return { size, data: Buffer.concat([dibHeader, pixelBytes, andMask]) };
}

function buildWindowsIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;

  for (const { size, data } of entries) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)]);
}

function copyFfmpegBundle(destFfmpegDir) {
  const srcFfmpeg = path.join(rootDir, 'public/ffmpeg');
  if (!fs.existsSync(srcFfmpeg)) return;
  fs.cpSync(srcFfmpeg, destFfmpegDir, { recursive: true, force: true });
  const destWasm = path.join(destFfmpegDir, 'ffmpeg-core.wasm');
  if (!fs.existsSync(destWasm)) {
    const partNames = fs
      .readdirSync(destFfmpegDir)
      .filter((name) => /^ffmpeg-core\.wasm\.[a-z]{2}$/.test(name))
      .sort();
    if (partNames.length > 0) {
      fs.writeFileSync(
        destWasm,
        Buffer.concat(partNames.map((name) => fs.readFileSync(path.join(destFfmpegDir, name)))),
      );
      for (const name of partNames) {
        fs.rmSync(path.join(destFfmpegDir, name), { force: true });
      }
    }
  }
}

function copyCommonAssets(targetDir) {
  const batmanCover = path.join(rootDir, 'public/batman-cover.jpg');
  if (fs.existsSync(batmanCover)) {
    fs.copyFileSync(batmanCover, path.join(targetDir, 'batman-cover.jpg'));
  }
  const webManifest = path.join(rootDir, 'public/manifest.webmanifest');
  if (fs.existsSync(webManifest)) {
    fs.copyFileSync(webManifest, path.join(targetDir, 'manifest.webmanifest'));
  }
  const srcIcons = path.join(rootDir, 'public/app-icons');
  if (fs.existsSync(srcIcons)) {
    fs.cpSync(srcIcons, path.join(targetDir, 'icons'), { recursive: true, force: true });
    const icon192 = path.join(srcIcons, 'icon-192.png');
    const icon512 = path.join(srcIcons, 'icon-512.png');
    if (fs.existsSync(icon192)) {
      fs.copyFileSync(icon192, path.join(targetDir, 'favicon.png'));
      fs.copyFileSync(icon192, path.join(targetDir, 'apple-touch-icon.png'));
      fs.copyFileSync(icon192, path.join(targetDir, 'pwa-192x192.png'));
    }
    if (fs.existsSync(icon512)) {
      fs.copyFileSync(icon512, path.join(targetDir, 'pwa-512x512.png'));
    }
  }
  copyFfmpegBundle(path.join(targetDir, 'ffmpeg'));
}

function main() {
  execFileSync(process.execPath, [path.join(__dirname, 'build-symphony.mjs')], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  const builtHtml = path.join(rootDir, 'public/symphony-no-9.html');
  if (!fs.existsSync(builtHtml)) {
    throw new Error('Missing public/symphony-no-9.html after build-symphony.mjs');
  }

  fs.rmSync(pcDistDir, { recursive: true, force: true });
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(portableDir, { recursive: true });

  // 1. Generate Windows .ico (16/32/48 32-bit BGRA DIBs — 100% compatible with rcedit & Windows Explorer)
  const srcIconPng = path.join(rootDir, 'public/app-icons/icon-192.png');
  if (fs.existsSync(srcIconPng)) {
    const decoded = decodePngRgba(fs.readFileSync(srcIconPng));
    const dibEntries = [16, 32, 48].map((sz) =>
      encodeBmpDibEntry(sz, resizeRgbaBox(decoded, sz)),
    );
    fs.writeFileSync(path.join(pcDistDir, 'nexus-icon.ico'), buildWindowsIco(dibEntries));
  }

  // 2. Stage Electron Desktop App directory (pc-dist/app/)
  fs.copyFileSync(builtHtml, path.join(appDir, 'index.html'));
  copyCommonAssets(appDir);

  fs.writeFileSync(
    path.join(appDir, 'package.json'),
    JSON.stringify(
      {
        name: 'nexus-1-desktop',
        productName: 'NEXUS #1',
        version: '1.0.4',
        description: 'NEXUS #1 Desktop Media Player, File Manager & PDF Reader',
        main: 'electron-main.cjs',
      },
      null,
      2,
    ),
    'utf8',
  );

  fs.writeFileSync(
    path.join(appDir, 'preload.cjs'),
    `'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('__NEXUS_DESKTOP__', {
  consumePendingExternalFile: () => ipcRenderer.invoke('nexus:consume-external-file'),
});
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(appDir, 'electron-main.cjs'),
    `'use strict';
const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const MEDIA_TOKEN = crypto.randomBytes(24).toString('hex');
const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
};

let serverPort = 0;
let mainWindow = null;
let pendingExternalPath = null;

app.setAppUserModelId('com.nexus1.desktop');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function extractFileArg(argv) {
  for (let i = argv.length - 1; i >= 1; i--) {
    const raw = String(argv[i] || '').trim();
    if (!raw || raw.startsWith('-')) continue;
    try {
      const resolved = path.resolve(raw);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {}
  }
  return null;
}

function buildExternalPayload(filePath) {
  if (!filePath || !serverPort) return null;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return null;
    const ext = path.extname(filePath).toLowerCase();
    return {
      name: path.basename(filePath),
      type: MIME_MAP[ext] || 'application/octet-stream',
      size: st.size,
      lastModified: Math.round(st.mtimeMs || Date.now()),
      absolutePath: filePath,
      nativeUrl: \`http://127.0.0.1:\${serverPort}/local-media?token=\${encodeURIComponent(MEDIA_TOKEN)}&path=\${encodeURIComponent(filePath)}\`,
    };
  } catch {
    return null;
  }
}

function serveFileWithRange(req, res, filePath, cacheControl) {
  let st;
  try {
    st = fs.statSync(filePath);
    if (!st.isFile()) throw new Error('Not file');
  } catch {
    res.writeHead(404);
    res.end();
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  const total = st.size;
  const rangeHdr = req.headers.range;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mime);
  if (cacheControl) res.setHeader('Cache-Control', cacheControl);

  if (rangeHdr && total > 0) {
    const m = /^bytes=(\\d*)-(\\d*)$/i.exec(String(rangeHdr).trim());
    if (m) {
      let start = m[1] ? Number(m[1]) : 0;
      let end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
      if (!m[1] && m[2]) {
        start = Math.max(0, total - Number(m[2]));
        end = total - 1;
      }
      if (start < 0 || start >= total || end < start) {
        res.writeHead(416, { 'Content-Range': \`bytes */\${total}\` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': \`bytes \${start}-\${end}/\${total}\`,
        'Content-Length': end - start + 1,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, { 'Content-Length': total });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function startLocalServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type',
          'Access-Control-Max-Age': '86400',
        });
        res.end();
        return;
      }

      const parsed = new URL(req.url || '/', 'http://127.0.0.1');

      if (parsed.pathname === '/api/health') {
        const body = JSON.stringify({ ok: true, desktop: true });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(body);
        return;
      }

      if (parsed.pathname.startsWith('/api/')) {
        const body = JSON.stringify({ error: 'Offline desktop mode' });
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(body);
        return;
      }

      if (parsed.pathname === '/local-media') {
        if (parsed.searchParams.get('token') !== MEDIA_TOKEN) {
          res.writeHead(403);
          res.end();
          return;
        }
        const target = parsed.searchParams.get('path') || '';
        serveFileWithRange(req, res, target, 'no-store');
        return;
      }

      let rel = '/index.html';
      try {
        rel = decodeURIComponent(parsed.pathname === '/' ? '/index.html' : parsed.pathname);
      } catch {
        rel = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
      }
      const safePath = path.normalize(rel).replace(/^(\\.\\.[\\/\\\\])+/, '');
      const absPath = path.join(__dirname, safePath);
      if (absPath.startsWith(__dirname) && fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
        serveFileWithRange(req, res, absPath, safePath.endsWith('.html') ? 'no-cache' : 'public, max-age=3600');
        return;
      }

      // Return true 404 for missing static files (like /sw.js or /favicon.ico) instead of HTML
      if (path.extname(safePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      serveFileWithRange(req, res, path.join(__dirname, 'index.html'), 'no-cache');
    });

    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(serverPort);
    });
  });
}

const initialFile = extractFileArg(process.argv);
if (initialFile) pendingExternalPath = initialFile;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const f = extractFileArg(argv);
    if (f) {
      pendingExternalPath = f;
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
        mainWindow.webContents
          .executeJavaScript("window.dispatchEvent(new CustomEvent('nexus-external-file'))")
          .catch(() => {});
      }
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    await startLocalServer();

    ipcMain.handle('nexus:consume-external-file', () => {
      const next = pendingExternalPath;
      pendingExternalPath = null;
      return { file: buildExternalPayload(next) };
    });

    const iconPath = path.join(__dirname, 'icons', 'icon-192.png');
    mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 420,
      minHeight: 540,
      title: 'NEXUS #1',
      backgroundColor: '#09090b',
      ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url) && !url.startsWith(\`http://127.0.0.1:\${serverPort}\`)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    await mainWindow.loadURL(\`http://127.0.0.1:\${serverPort}/\`);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
`,
    'utf8',
  );

  // 3. Stage Portable PC Offline bundle (pc-dist/portable/)
  fs.copyFileSync(builtHtml, path.join(portableDir, 'nexus-1.html'));
  copyCommonAssets(portableDir);
  fs.writeFileSync(
    path.join(portableDir, 'Launch-NEXUS-1-Windows.bat'),
    `@echo off
setlocal
set "APP_FILE=%~dp0nexus-1.html"
where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app="%APP_FILE%"
  exit /b 0
)
if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (
  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_FILE%"
  exit /b 0
)
if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (
  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_FILE%"
  exit /b 0
)
if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (
  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_FILE%"
  exit /b 0
)
start "" "%APP_FILE%"
`,
    'utf8',
  );

  console.log(`Staged PC desktop app & portable bundle in ${pcDistDir}`);
}

main();
