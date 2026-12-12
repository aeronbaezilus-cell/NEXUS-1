import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pcDistDir = path.join(rootDir, 'pc-dist');
const appDir = path.join(pcDistDir, 'app');
const portableDir = path.join(pcDistDir, 'portable');

function buildPngIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(pngEntries.length, 4);

  const dirEntries = [];
  let offset = 6 + pngEntries.length * 16;

  for (const { size, data } of pngEntries) {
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

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.data)]);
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

  // 1. Generate Windows .ico from bundled Batman cover PNGs
  const icoSources = [
    { size: 48, file: path.join(rootDir, 'public/app-icons/icon-48.png') },
    { size: 96, file: path.join(rootDir, 'public/app-icons/icon-96.png') },
    { size: 192, file: path.join(rootDir, 'public/app-icons/icon-192.png') },
  ]
    .filter((item) => fs.existsSync(item.file))
    .map((item) => ({ size: item.size, data: fs.readFileSync(item.file) }));

  if (icoSources.length > 0) {
    fs.writeFileSync(path.join(pcDistDir, 'nexus-icon.ico'), buildPngIco(icoSources));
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
        version: '1.0.3',
        description: 'NEXUS #1 Desktop Media Player, File Manager & PDF Reader',
        author: 'NEXUS',
        license: 'MIT',
        main: 'electron-main.cjs',
        build: {
          appId: 'com.nexus1.desktop',
          productName: 'NEXUS #1',
          directories: {
            output: '../dist-win',
          },
          files: ['**/*', '!node_modules/**'],
          asar: false,
          win: {
            target: [
              { target: 'nsis', arch: ['x64'] },
              { target: 'portable', arch: ['x64'] },
            ],
            icon: 'icons/icon-512.png',
            executableName: 'NEXUS-1',
          },
          nsis: {
            oneClick: false,
            perMachine: false,
            allowToChangeInstallationDirectory: true,
            createDesktopShortcut: true,
            createStartMenuShortcut: true,
            shortcutName: 'NEXUS #1',
            artifactName: 'NEXUS-1-Setup-${version}.${ext}',
          },
          portable: {
            artifactName: 'NEXUS-1-Portable-${version}.${ext}',
          },
        },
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

      const rel = decodeURIComponent(parsed.pathname === '/' ? '/index.html' : parsed.pathname);
      const safePath = path.normalize(rel).replace(/^(\\.\\.[\\/\\\\])+/, '');
      const absPath = path.join(__dirname, safePath);
      if (!absPath.startsWith(__dirname) || !fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
        serveFileWithRange(req, res, path.join(__dirname, 'index.html'), 'no-cache');
        return;
      }
      serveFileWithRange(req, res, absPath, 'public, max-age=3600');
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

    mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 420,
      minHeight: 540,
      title: 'NEXUS #1',
      backgroundColor: '#09090b',
      icon: path.join(__dirname, 'icons', 'icon-192.png'),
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
  start "" msedge --app="file:///%APP_FILE:\=/%"
  exit /b 0
)
if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (
  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="file:///%APP_FILE:\=/%"
  exit /b 0
)
if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (
  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="file:///%APP_FILE:\=/%"
  exit /b 0
)
start "" "%APP_FILE%"
`,
    'utf8',
  );

  console.log(`Staged PC desktop app & portable bundle in ${pcDistDir}`);
}

main();
