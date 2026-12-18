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
const { contextBridge, ipcRenderer, webUtils } = require('electron');

let cachedMediaBase = '';
function getMediaBase() {
  if (cachedMediaBase) return cachedMediaBase;
  try {
    cachedMediaBase = String(ipcRenderer.sendSync('nexus:get-media-base-sync') || '');
  } catch {}
  return cachedMediaBase;
}

contextBridge.exposeInMainWorld('__NEXUS_DESKTOP__', {
  consumePendingExternalFile: () => ipcRenderer.invoke('nexus:consume-external-file'),
  getLocalMediaUrlForFile: (file) => {
    try {
      if (!file || typeof webUtils?.getPathForFile !== 'function') return null;
      const diskPath = String(webUtils.getPathForFile(file) || '').trim();
      if (!diskPath) return null;
      const base = getMediaBase();
      if (!base) return { nativePath: diskPath, nativeUrl: '' };
      return {
        nativePath: diskPath,
        nativeUrl: base + '&path=' + encodeURIComponent(diskPath),
      };
    } catch {
      return null;
    }
  },
  resolveNativeUrl: (diskPath) => {
    try {
      const clean = String(diskPath || '').trim();
      if (!clean) return '';
      const base = getMediaBase();
      return base ? base + '&path=' + encodeURIComponent(clean) : '';
    } catch {
      return '';
    }
  },
  writeNativeFile: (absolutePath, bytes, preserveLastModifiedMs) =>
    ipcRenderer.invoke('nexus:write-native-file', {
      absolutePath,
      bytes,
      preserveLastModifiedMs: Number(preserveLastModifiedMs) || 0,
    }),
  renameNativeFile: (absolutePath, newName, lastModifiedMs) =>
    ipcRenderer.invoke('nexus:rename-native-file', {
      absolutePath,
      newName,
      lastModifiedMs: Number(lastModifiedMs) || 0,
    }),
  setNativeFileTime: (absolutePath, lastModifiedMs) =>
    ipcRenderer.invoke('nexus:set-native-mtime', {
      absolutePath,
      lastModifiedMs: Number(lastModifiedMs) || 0,
    }),
  deleteNativeFile: (absolutePath) =>
    ipcRenderer.invoke('nexus:delete-native-file', { absolutePath }),
  moveNativeFile: (absolutePath, targetDir) =>
    ipcRenderer.invoke('nexus:move-native-file', { absolutePath, targetDir }),
  createNativeFolder: (targetDir) =>
    ipcRenderer.invoke('nexus:create-native-folder', { targetDir }),
  revealInFolder: (absolutePath) =>
    ipcRenderer.invoke('nexus:reveal-in-folder', { absolutePath }),
  pickAndScanFolder: () => ipcRenderer.invoke('nexus:pick-and-scan-folder'),
  scanNativeDir: (rootDir) => ipcRenderer.invoke('nexus:scan-native-dir', { rootDir }),
  saveTextFile: (defaultName, content, mimeType) =>
    ipcRenderer.invoke('nexus:save-text-file', { defaultName, content, mimeType }),
});
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(appDir, 'electron-main.cjs'),
    `'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

// Always keep a single permanent AppData directory & origin across Setup and Portable runs
app.setName('NEXUS-1-Desktop');
const PERSISTENT_USER_DATA = path.join(app.getPath('appData'), 'NEXUS-1-Desktop');
try {
  fs.mkdirSync(PERSISTENT_USER_DATA, { recursive: true });
} catch {}
app.setPath('userData', PERSISTENT_USER_DATA);
app.commandLine.appendSwitch('unlimited-storage');

const FIXED_PORT_START = 47831;
const FIXED_PORT_END = 47840;

function loadOrCreatePersistentMediaToken() {
  const tokenFile = path.join(PERSISTENT_USER_DATA, 'media-token.txt');
  try {
    if (fs.existsSync(tokenFile)) {
      const existing = fs.readFileSync(tokenFile, 'utf8').trim();
      if (existing.length >= 24) return existing;
    }
  } catch {}
  const fresh = crypto.randomBytes(24).toString('hex');
  try {
    fs.writeFileSync(tokenFile, fresh, 'utf8');
  } catch {}
  return fresh;
}

const MEDIA_TOKEN = loadOrCreatePersistentMediaToken();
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
  '.m4b': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wma': 'audio/x-ms-wma',
  '.weba': 'audio/webm',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.mka': 'audio/x-matroska',
  '.amr': 'audio/amr',
  '.3gp': 'audio/3gpp',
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
      const rs = fs.createReadStream(filePath, { start, end });
      rs.on('error', () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      rs.pipe(res);
      return;
    }
  }

  res.writeHead(200, { 'Content-Length': total });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const rs = fs.createReadStream(filePath);
  rs.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  rs.pipe(res);
}

function listenOnFixedPort(srv, port) {
  return new Promise((resolve, reject) => {
    const onErr = (err) => {
      srv.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      srv.removeListener('error', onErr);
      const addr = srv.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve(serverPort);
    };
    srv.once('error', onErr);
    srv.once('listening', onListening);
    srv.listen(port, '127.0.0.1');
  });
}

async function startLocalServer() {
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

  for (let p = FIXED_PORT_START; p <= FIXED_PORT_END; p += 1) {
    try {
      return await listenOnFixedPort(srv, p);
    } catch (err) {
      if (err && err.code === 'EADDRINUSE' && p < FIXED_PORT_END) continue;
      if (err && err.code === 'EADDRINUSE') break;
      throw err;
    }
  }
  return await listenOnFixedPort(srv, 0);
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
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (f) {
        mainWindow.webContents
          .executeJavaScript("window.dispatchEvent(new CustomEvent('nexus-external-file'))")
          .catch(() => {});
      }
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      try { session.defaultSession.setPermissionCheckHandler(() => true); } catch {}
      session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        if (permission === 'persistent-storage' || permission === 'storage-access' || permission === 'media') {
          callback(true);
          return;
        }
        callback(true);
      });
    } catch {}

    await startLocalServer();

    ipcMain.on('nexus:get-media-base-sync', (event) => {
      event.returnValue = serverPort
        ? \`http://127.0.0.1:\${serverPort}/local-media?token=\${encodeURIComponent(MEDIA_TOKEN)}\`
        : '';
    });

    ipcMain.handle('nexus:consume-external-file', () => {
      const next = pendingExternalPath;
      pendingExternalPath = null;
      return { file: buildExternalPayload(next) };
    });

    ipcMain.handle('nexus:write-native-file', (_event, payload) => {
      try {
        const abs = String(payload?.absolutePath || '').trim();
        if (!abs || abs.includes('\\0')) return { written: false, error: 'Invalid path' };
        const rawBytes = payload?.bytes;
        const buf = rawBytes instanceof Uint8Array
          ? Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
          : Buffer.isBuffer(rawBytes)
            ? rawBytes
            : typeof rawBytes === 'string'
              ? Buffer.from(rawBytes, 'base64')
              : null;
        if (!buf || buf.length === 0) return { written: false, error: 'Empty payload' };
        const prevMtimeMs = fs.existsSync(abs) ? Number(fs.statSync(abs).mtimeMs || 0) : 0;
        const reqMs = Number(payload?.preserveLastModifiedMs || 0);
        const keepMs = (reqMs > 0 && (prevMtimeMs <= 0 || reqMs <= prevMtimeMs + 5000))
          ? reqMs
          : (prevMtimeMs > 0 ? prevMtimeMs : reqMs);
        const parent = path.dirname(abs);
        if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
        const tmp = path.join(parent, '.' + path.basename(abs) + '.nxtmp_' + Date.now());
        fs.writeFileSync(tmp, buf);
        try {
          fs.renameSync(tmp, abs);
        } catch {
          fs.writeFileSync(abs, buf);
          try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        }
        if (keepMs > 0) {
          const dt = new Date(keepMs);
          try { fs.utimesSync(abs, dt, dt); } catch {}
        }
        const st = fs.statSync(abs);
        return {
          written: true,
          size: st.size,
          lastModified: keepMs > 0 ? Math.round(keepMs) : Math.round(st.mtimeMs || Date.now()),
        };
      } catch (err) {
        return { written: false, error: err && err.message ? err.message : 'Write failed' };
      }
    });

    ipcMain.handle('nexus:rename-native-file', (_event, payload) => {
      try {
        const abs = String(payload?.absolutePath || '').trim();
        const cleanName = path.basename(String(payload?.newName || '').trim()).replace(/[\\/:*?"<>|]/g, '');
        const reqMs = Number(payload?.lastModifiedMs || 0);
        if (!abs || abs.includes('\\0') || !cleanName || cleanName === '.' || cleanName === '..') {
          return { renamed: false };
        }
        if (!fs.existsSync(abs)) return { renamed: false };
        const prevMs = Number(fs.statSync(abs).mtimeMs || 0);
        const keepMs = reqMs > 0 ? reqMs : prevMs;
        const dst = path.join(path.dirname(abs), cleanName);
        if (dst !== abs) {
          fs.renameSync(abs, dst);
        }
        if (keepMs > 0) {
          const dt = new Date(keepMs);
          try { fs.utimesSync(dst, dt, dt); } catch {}
        }
        return {
          renamed: true,
          newAbsolutePath: dst,
          newName: cleanName,
          lastModified: keepMs > 0 ? Math.round(keepMs) : undefined,
        };
      } catch {
        return { renamed: false };
      }
    });

    ipcMain.handle('nexus:set-native-mtime', (_event, payload) => {
      try {
        const abs = String(payload?.absolutePath || '').trim();
        const ms = Number(payload?.lastModifiedMs || 0);
        if (!abs || abs.includes('\\0') || !(ms > 0) || !fs.existsSync(abs)) {
          return { updated: false };
        }
        const dt = new Date(ms);
        fs.utimesSync(abs, dt, dt);
        return { updated: true, lastModified: Math.round(ms) };
      } catch {
        return { updated: false };
      }
    });

    ipcMain.handle('nexus:delete-native-file', async (_event, payload) => {
      try {
        const abs = String(payload?.absolutePath || '').trim();
        if (!abs || abs.includes('\\0')) return { deleted: false };
        if (!fs.existsSync(abs)) return { deleted: true };
        try {
          await shell.trashItem(abs);
        } catch {
          fs.unlinkSync(abs);
        }
        return { deleted: !fs.existsSync(abs) };
      } catch {
        return { deleted: false };
      }
    });

    ipcMain.handle('nexus:move-native-file', (_event, payload) => {
      try {
        const abs = String(payload?.absolutePath || '').trim();
        const targetDir = String(payload?.targetDir || '').trim();
        if (!abs || abs.includes('\\0') || !targetDir || targetDir.includes('\\0')) {
          return { moved: false };
        }
        if (!fs.existsSync(abs)) return { moved: false };
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
        const dst = path.join(targetDir, path.basename(abs));
        if (dst !== abs) {
          try {
            fs.renameSync(abs, dst);
          } catch {
            fs.copyFileSync(abs, dst);
            fs.unlinkSync(abs);
          }
        }
        return { moved: true, newAbsolutePath: dst };
      } catch {
        return { moved: false };
      }
    });

    ipcMain.handle('nexus:create-native-folder', (_event, payload) => {
      try {
        const targetDir = String(payload?.targetDir || '').trim();
        if (!targetDir || targetDir.includes('\\0')) return { created: false };
        fs.mkdirSync(targetDir, { recursive: true });
        return { created: fs.existsSync(targetDir) };
      } catch {
        return { created: false };
      }
    });

    ipcMain.handle('nexus:reveal-in-folder', (_event, payload) => {
      try {
        const abs = String(payload?.absolutePath || '').trim();
        if (abs && fs.existsSync(abs)) shell.showItemInFolder(abs);
      } catch {}
    });

    function __nxCategoryForFile(name, mime) {
      const ext = path.extname(String(name || '')).toLowerCase().replace(/^\\./, '');
      if (/^audio\\//.test(mime) || /^(mp3|m4a|m4b|aac|flac|fla|wav|ogg|oga|opus|wma|weba|aiff|aif|mka|amr|3gp|alac|ape|wv|mpc|mid|midi|mpga|mp2|mp1|adts|aax|caf|mac|tta|aifc|ac3|eac3|ec3|dts|dtshd|dca|mlp|thd|truehd|3ga|awb|spx|oma|aa3|at3|omg|voc|kar|rmi|mod|s3m|it|xm|mptm|stm|mtm|669|med|far|ult|okt|umx|itp|ptm)$/.test(ext)) return 'audio';
      if (/^video\\//.test(mime) || /^(mp4|mkv|webm|mov|avi|m4v|wmv|flv|ts|mts|m2ts|mpg|mpeg|ogv|3gp)$/.test(ext)) return 'video';
      if (/^image\\//.test(mime) || /^(jpg|jpeg|png|webp|gif|bmp|svg|avif|heic|heif)$/.test(ext)) return 'image';
      if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
      return 'other';
    }
    function __nxScanNativeDirectory(rootDir) {
      const cleanRoot = path.resolve(String(rootDir || '').trim());
      if (!cleanRoot || !fs.existsSync(cleanRoot) || !fs.statSync(cleanRoot).isDirectory()) return null;
      const entries = [];
      const folders = new Set();
      const base = serverPort ? \`http://127.0.0.1:\${serverPort}/local-media?token=\${encodeURIComponent(MEDIA_TOKEN)}\` : '';
      const walk = (dir, relDir) => {
        let dirents = [];
        try { dirents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const d of dirents) {
          if (!d.name || d.name.startsWith('.')) continue;
          const abs = path.join(dir, d.name);
          const rel = relDir ? relDir + '/' + d.name : d.name;
          if (d.isDirectory()) { folders.add(rel); walk(abs, rel); }
          else if (d.isFile()) {
            try {
              const st = fs.statSync(abs);
              const ext = path.extname(d.name).toLowerCase().replace(/^\\./, '');
              const mime = MIME_MAP['.' + ext] || '';
              entries.push({ id: 'fs:' + rel, name: d.name, relativePath: rel, folderPath: relDir, size: st.size, lastModified: Math.round(st.mtimeMs || Date.now()), mimeType: mime, category: __nxCategoryForFile(d.name, mime), extension: ext, nativePath: abs, nativeUrl: base ? base + '&path=' + encodeURIComponent(abs) : '' });
            } catch {}
          }
        }
      };
      walk(cleanRoot, '');
      return { rootDir: cleanRoot, rootName: path.basename(cleanRoot) || cleanRoot, entries, folders: Array.from(folders) };
    }
    ipcMain.handle('nexus:scan-native-dir', (_event, payload) => {
      try {
        const dir = String(payload?.rootDir || '').trim();
        if (!dir || dir.includes('\\0')) return null;
        return __nxScanNativeDirectory(dir);
      } catch { return null; }
    });
    ipcMain.handle('nexus:pick-and-scan-folder', async () => {
      try {
        const res = await dialog.showOpenDialog(mainWindow || undefined, { title: 'Select Music & Media Folder', properties: ['openDirectory'] });
        if (res.canceled || !res.filePaths || !res.filePaths[0]) return { canceled: true };
        return __nxScanNativeDirectory(res.filePaths[0]) || { error: 'Could not read folder' };
      } catch (err) { return { error: err && err.message ? err.message : 'Folder picker failed' }; }
    });

    ipcMain.handle('nexus:save-text-file', async (_event, payload) => {
      try {
        const cleanName = path.basename(String(payload?.defaultName || 'nexus-1-backup.json').trim()).replace(/[\\/:*?"<>|]/g, '_') || 'nexus-1-backup.json';
        const content = typeof payload?.content === 'string' ? payload.content : '';
        const isHtml = cleanName.toLowerCase().endsWith('.html') || String(payload?.mimeType || '').includes('html');
        const res = await dialog.showSaveDialog(mainWindow || undefined, {
          title: isHtml ? 'Save NEXUS #1 Standalone HTML' : 'Export NEXUS #1 Library Backup',
          defaultPath: path.join(app.getPath('downloads'), cleanName),
          filters: isHtml
            ? [{ name: 'HTML App', extensions: ['html', 'htm'] }]
            : [{ name: 'NEXUS Backup JSON', extensions: ['json'] }, { name: 'All Files', extensions: ['*'] }],
        });
        if (res.canceled || !res.filePath) {
          return { saved: false, canceled: true };
        }
        fs.writeFileSync(res.filePath, content, 'utf8');
        return { saved: true, filePath: res.filePath };
      } catch (err) {
        return { saved: false, error: err && err.message ? err.message : 'Save failed' };
      }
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

    mainWindow.on('close', () => {
      try {
        mainWindow.webContents.executeJavaScript("window.dispatchEvent(new CustomEvent('nexus:flush-progress'))").catch(() => {});
      } catch {}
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
