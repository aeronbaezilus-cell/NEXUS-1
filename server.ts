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

async function startServer() {
  const app = express();
  const allowedApkOrigins = new Set([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
  ]);

  app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '');
    if (allowedApkOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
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

  app.get('/api/download-html', (_req, res) => {
    const file = resolvePublicFile('symphony-no-9.html');
    if (!file) {
      res.status(404).send('Standalone HTML not generated yet.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="nexus-1.html"',
    );
    res.sendFile(file);
  });

  app.get('/symphony-no-9.html', (_req, res) => {
    const file = resolvePublicFile('symphony-no-9.html');
    if (!file) {
      res.status(404).send('Symphony No. 9 HTML not found.');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.sendFile(file);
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
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.sendFile(symphonyHtml);
      return;
    }
    next();
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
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
    console.log(`Symphony No. 9 server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
