import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import {
  handleCompleteSession,
  handleCreateSession,
  handleExtractSubtitle,
  handlePrepareMp3,
  handlePrepareRemux,
  handleProbeHeader,
  handleProbeSession,
  handleServeAudioSegment,
  handleServeMp3,
  handleServeRemuxMp4,
  handleServeSegment,
  handleUploadChunk,
} from './server/videoEngine.ts';
import {
  handleBrowserClearData,
  handleBrowserFrame,
  handleBrowserInput,
  handleBrowserMjpeg,
  handleBrowserNavigate,
  handleBrowserSession,
  handleBrowserState,
  handleBrowserViewport,
  handleDownloadStream,
  handleProxyVideoStream,
  handleResolveLink,
} from './server/browserEngine.ts';
import { handleAiAnalyze, handleAiStatus } from './server/aiAnalyst.ts';
import {
  handleDeleteDownloadJob,
  handleGetDownloadJob,
  handleInspectVideoUrl,
  handleServeDownloadJobFile,
  handleStartDownloadJob,
} from './server/urlDownloader.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const compressedFfmpegCache = new Map<string, Buffer>();

function resolvePublicFile(relPath: string): string | null {
  const candidates = [
    path.resolve(__dirname, 'public', relPath),
    path.resolve(__dirname, 'dist', relPath),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function isLocalHostOrigin(origin: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?$/i.test(origin);
}

function normalizeHttpOrigin(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (isLocalHostOrigin(parsed.origin)) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function buildServerCandidates(req: express.Request): string[] {
  const candidates: string[] = [];
  const add = (url: string) => {
    const norm = normalizeHttpOrigin(url);
    if (norm && !candidates.includes(norm)) candidates.push(norm);
    if (norm.startsWith('https://ais-dev-')) {
      const pre = norm.replace('https://ais-dev-', 'https://ais-pre-');
      if (!candidates.includes(pre)) candidates.push(pre);
    }
  };

  add(String(process.env.SHARED_APP_URL || ''));
  add(String(process.env.NEXUS_SERVER_URL || ''));

  const fwdProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const fwdHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
    .split(',')[0]
    .trim();
  if (fwdHost) {
    add(`${fwdProto || 'https'}://${fwdHost}`);
  }

  add(String(process.env.APP_URL || ''));

  // Prefer public ais-pre / non-dev URLs ahead of ais-dev URLs so standalone HTML/APKs connect without dev auth cookies
  return [
    ...candidates.filter((u) => !u.includes('://ais-dev-')),
    ...candidates.filter((u) => u.includes('://ais-dev-')),
  ];
}

const rawHtmlFileCache = new Map<string, { mtimeMs: number; raw: string }>();
const gzipHtmlResponseCache = new Map<string, { mtimeMs: number; gz: Buffer }>();

function readCachedHtml(filePath: string): { mtimeMs: number; raw: string } {
  const stat = fs.statSync(filePath);
  const hit = rawHtmlFileCache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs) {
    return hit;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const next = { mtimeMs: stat.mtimeMs, raw };
  rawHtmlFileCache.set(filePath, next);
  return next;
}

function injectServerConfigIntoHtml(html: string, req: express.Request): string {
  const candidates = buildServerCandidates(req);
  if (candidates.length === 0) return html;
  const cleaned = html.replace(/<script id="__nexus-server-bootstrap__">[\s\S]*?<\/script>/gi, '');
  const bootstrap = `<script id="__nexus-server-bootstrap__">(function(){try{window.__NEXUS_SERVER_CANDIDATES__=${JSON.stringify(
    candidates,
  )};if(!window.__NEXUS_SERVER_URL__){window.__NEXUS_SERVER_URL__=${JSON.stringify(
    candidates[0],
  )};}}catch(e){}})();</script>`;
  const headIdx = cleaned.indexOf('</head>');
  if (headIdx === -1) return bootstrap + cleaned;
  return cleaned.slice(0, headIdx) + bootstrap + cleaned.slice(headIdx);
}

function getCachedGzippedHtml(
  filePath: string,
  req: express.Request,
): { html: string; gz: Buffer | null } {
  const { mtimeMs, raw } = readCachedHtml(filePath);
  const candidates = buildServerCandidates(req);
  const key = `${filePath}|${candidates.join(',')}`;
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (/\bgzip\b/i.test(acceptEnc)) {
    const cached = gzipHtmlResponseCache.get(key);
    if (cached && cached.mtimeMs === mtimeMs) {
      return { html: '', gz: cached.gz };
    }
    const htmlWithServer = injectServerConfigIntoHtml(raw, req);
    const gz = zlib.gzipSync(Buffer.from(htmlWithServer, 'utf-8'), { level: 6 });
    if (gzipHtmlResponseCache.size > 12) gzipHtmlResponseCache.clear();
    gzipHtmlResponseCache.set(key, { mtimeMs, gz });
    return { html: htmlWithServer, gz };
  }
  return { html: injectServerConfigIntoHtml(raw, req), gz: null };
}

async function startServer() {
  const app = express();

  app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '').trim();
    res.setHeader('Access-Control-Allow-Origin', origin && origin !== 'null' ? origin : '*');
    if (origin && origin !== 'null') {
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Accept');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Content-Length, Accept-Ranges, Content-Disposition');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
      ffmpegReady: true,
      videoStreaming: true,
      browserReady: true,
      aiReady: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/ai/status', handleAiStatus);
  app.post('/api/ai/analyze', handleAiAnalyze);

  app.post('/api/browser/session', handleBrowserSession);
  app.get('/api/browser/state', handleBrowserState);
  app.post('/api/browser/navigate', handleBrowserNavigate);
  app.post('/api/browser/viewport', handleBrowserViewport);
  app.post('/api/browser/input', handleBrowserInput);
  app.post('/api/browser/clear-data', handleBrowserClearData);
  app.get('/api/browser/mjpeg/:profile', handleBrowserMjpeg);
  app.get('/api/browser/frame/:profile', handleBrowserFrame);
  app.post('/api/browser/resolve-link', handleResolveLink);
  app.get('/api/browser/proxy-stream', handleProxyVideoStream);
  app.get('/api/browser/download', handleDownloadStream);

  app.post('/api/video-url/inspect', handleInspectVideoUrl);
  app.post('/api/video-url/job', handleStartDownloadJob);
  app.get('/api/video-url/job/:id', handleGetDownloadJob);
  app.get('/api/video-url/job/:id/file', handleServeDownloadJobFile);
  app.delete('/api/video-url/job/:id', handleDeleteDownloadJob);

  app.post(
    '/api/video/probe-header',
    express.raw({ limit: '8mb', type: '*/*' }),
    handleProbeHeader,
  );
  app.post('/api/video/session', handleCreateSession);
  app.put(
    '/api/video/session/:id/chunk',
    express.raw({ limit: '16mb', type: '*/*' }),
    handleUploadChunk,
  );
  app.post('/api/video/session/:id/complete', handleCompleteSession);
  app.get('/api/video/session/:id/probe', handleProbeSession);
  app.get('/api/video/session/:id/subtitle/:streamIndex', handleExtractSubtitle);
  app.post('/api/video/session/:id/prepare-remux', handlePrepareRemux);
  app.get('/api/video/session/:id/remux.mp4', handleServeRemuxMp4);
  app.get('/api/video/session/:id/segment', handleServeSegment);
  app.get('/api/video/session/:id/audio-segment', handleServeAudioSegment);
  app.post('/api/video/session/:id/to-mp3', handlePrepareMp3);
  app.get('/api/video/session/:id/output.mp3', handleServeMp3);

  app.post('/api/tts', (_req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Cloud TTS is not configured on this server. Using offline device voices.',
      });
      return;
    }
    res.status(501).json({
      error: 'Cloud TTS endpoint is disabled; offline device voices are active.',
    });
  });

  app.post('/api/universe-image', (_req, res) => {
    res.status(501).json({
      error: 'AI universe backdrop generation requires configuring an image-capable server key.',
    });
  });

  app.get('/api/download-html', (req, res) => {
    const file = resolvePublicFile('symphony-no-9.html');
    if (!file) {
      res.status(404).send('Standalone HTML not generated yet.');
      return;
    }
    const { html: htmlWithServer, gz } = getCachedGzippedHtml(file, req);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="nexus-1.html"',
    );
    if (gz) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gz.length));
      res.send(gz);
      return;
    }
    res.send(htmlWithServer);
  });

  app.get('/symphony-no-9.html', (req, res) => {
    const file = resolvePublicFile('symphony-no-9.html');
    if (!file) {
      res.status(404).send('Symphony No. 9 HTML not found.');
      return;
    }
    const { html: htmlWithServer, gz } = getCachedGzippedHtml(file, req);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (gz) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gz.length));
      res.send(gz);
      return;
    }
    res.send(htmlWithServer);
  });

  const ffmpegDir = resolvePublicFile('ffmpeg');
  let rawWasmCache: Buffer | null = null;
  if (ffmpegDir) {
    app.get('/ffmpeg/:fileName', (req, res) => {
      const clean = path.basename(String(req.params.fileName || ''));
      if (!['worker.js', 'ffmpeg-core.js', 'ffmpeg-core.wasm'].includes(clean)) {
        res.status(404).end();
        return;
      }
      const target = path.join(ffmpegDir, clean);
      let fileBuf: Buffer | null = null;

      if (fs.existsSync(target)) {
        fileBuf = fs.readFileSync(target);
      } else if (clean === 'ffmpeg-core.wasm') {
        if (!rawWasmCache) {
          const partNames = fs
            .readdirSync(ffmpegDir)
            .filter((name) => /^ffmpeg-core\.wasm\.[a-z]{2}$/.test(name))
            .sort();
          if (partNames.length > 0) {
            rawWasmCache = Buffer.concat(
              partNames.map((name) => fs.readFileSync(path.join(ffmpegDir, name))),
            );
          }
        }
        fileBuf = rawWasmCache;
      }

      if (!fileBuf) {
        res.status(404).end();
        return;
      }

      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader(
        'Content-Type',
        clean.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8',
      );
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (/\bgzip\b/i.test(acceptEnc)) {
        let gz = compressedFfmpegCache.get(target);
        if (!gz) {
          gz = zlib.gzipSync(fileBuf, { level: 6 });
          compressedFfmpegCache.set(target, gz);
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        res.send(gz);
        return;
      }
      res.setHeader('Content-Length', String(fileBuf.length));
      res.send(fileBuf);
    });
  }

  app.get('/', (req, res, next) => {
    const symphonyHtml = resolvePublicFile('symphony-no-9.html');
    if (symphonyHtml) {
      const { html: htmlWithServer, gz } = getCachedGzippedHtml(symphonyHtml, req);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      if (gz) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        res.send(gz);
        return;
      }
      res.send(htmlWithServer);
      return;
    }
    next();
  });

  const publicDir = path.resolve(__dirname, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir, { index: false }));
  }

  let viteMiddleware: express.RequestHandler | null = null;
  if (!IS_PROD) {
    app.use((req, res, next) => {
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      next();
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const symphonyHtml = resolvePublicFile('symphony-no-9.html');
      if (symphonyHtml) {
        res.sendFile(symphonyHtml);
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXUS #1 server listening on http://0.0.0.0:${PORT}`);
    if (!IS_PROD) {
      void (async () => {
        try {
          const { createServer: createViteServer } = await import('vite');
          const vite = await createViteServer({
            server: { middlewareMode: true },
            appType: 'spa',
          });
          viteMiddleware = vite.middlewares;
        } catch (err) {
          console.error('Vite dev middleware initialization failed:', err);
        }
      })();
    }
  });
}

void startServer();
