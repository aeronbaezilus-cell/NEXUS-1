import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from '@google/genai';
import type { Request, Response } from 'express';
import fs from 'fs';
import { getBrowserDiagnosticsSummary } from './browserEngine.ts';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_FREE_MODEL = 'gemini-3.5-flash-lite';

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'No Gemini API key found on the server. Add your free GEMINI_API_KEY in Settings > Secrets to run AI analysis.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function collectServerDiagnostics() {
  const mem = process.memoryUsage();
  return {
    serverUptimeSec: Math.round(process.uptime()),
    memoryMb: {
      rss: Math.round(mem.rss / 1048576),
      heapUsed: Math.round(mem.heapUsed / 1048576),
    },
    ffmpegBinaryReady: fs.existsSync('/usr/bin/ffmpeg'),
    ffprobeBinaryReady: fs.existsSync('/usr/bin/ffprobe'),
    browserEngine: getBrowserDiagnosticsSummary(),
  };
}

function extractReadableMessage(raw: string): string {
  let msg = raw.trim();
  for (let i = 0; i < 3; i++) {
    if (!msg.startsWith('{')) break;
    try {
      const parsed = JSON.parse(msg) as { error?: { message?: string }; message?: string };
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === 'string' && inner.trim()) {
        msg = inner.trim();
        continue;
      }
      break;
    } catch {
      break;
    }
  }
  return msg;
}

function isTransientDemandError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  return /\b(503|502|504)\b|UNAVAILABLE|high demand|overloaded|try again later|ECONNRESET|ETIMEDOUT/i.test(raw);
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || 'AI request failed');
  const clean = extractReadableMessage(raw);
  if (/NO GEMINI API KEY|GEMINI_API_KEY is missing/i.test(clean)) {
    return { status: 503, message: clean };
  }
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    return {
      status: 403,
      message: 'Your Gemini API key was rejected or invalid. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Free Gemini quota limit reached right now. Wait a few seconds and try again, or verify your key in Settings > Secrets.',
    };
  }
  if (/NOT_FOUND|404/i.test(raw)) {
    return {
      status: 502,
      message: 'Requested Gemini model is unavailable right now. Please try again.',
    };
  }
  if (isTransientDemandError(err)) {
    return {
      status: 503,
      message: 'Gemini is temporarily busy with high demand right now. Wait a couple seconds and tap Ask / Analyze again.',
    };
  }
  return { status: 502, message: clean || 'Unable to reach Gemini right now. Please try again.' };
}

function buildModelConfig(model: string, systemInstruction: string) {
  if (model === PRIMARY_MODEL) {
    return {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    };
  }
  return { systemInstruction };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function handleAiStatus(_req: Request, res: Response): void {
  res.json({
    configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    model: PRIMARY_MODEL,
    server: collectServerDiagnostics(),
  });
}

export async function handleAiAnalyze(req: Request, res: Response): Promise<void> {
  let ai: GoogleGenAI;
  try {
    ai = createGeminiClient();
  } catch (err) {
    const info = formatGeminiError(err);
    res.status(info.status).json({ error: info.message });
    return;
  }

  const rawPrompt =
    typeof req.body?.prompt === 'string' && req.body.prompt.trim()
      ? req.body.prompt.trim().slice(0, 2000)
      : "Analyze the entire NEXUS #1 player right now and tell me what's up with everything (audio, video/MKV, browser/links, library, performance, and any errors).";

  const clientSnapshot =
    req.body?.snapshot && typeof req.body.snapshot === 'object' ? req.body.snapshot : {};

  const history = Array.isArray(req.body?.messages)
    ? req.body.messages
        .slice(-10)
        .filter(
          (m: unknown): m is { role: 'user' | 'model'; text: string } =>
            Boolean(m) &&
            typeof m === 'object' &&
            ((m as { role?: unknown }).role === 'user' || (m as { role?: unknown }).role === 'model') &&
            typeof (m as { text?: unknown }).text === 'string',
        )
        .map((m: { role: 'user' | 'model'; text: string }) => ({
          role: m.role,
          parts: [{ text: m.text.slice(0, 2000) }],
        }))
    : [];

  const fullContextPayload = {
    clientPlayerSnapshot: clientSnapshot,
    serverRuntimeDiagnostics: collectServerDiagnostics(),
  };

  const systemInstruction = `You are NEXUS AI, the built-in diagnostics & troubleshooting analyst for the NEXUS #1 media player, file manager, PDF reader, and streaming browser.
Your job is to look closely at the real live telemetry JSON provided by the app and tell the user clearly and honestly what's going on across all systems:
1. Overall Verdict (1-2 crisp sentences on overall player health).
2. Audio & Music Player (Web Audio state, tracks, playlists, audiobooks, any suspended AudioContext or decode alerts).
3. Video & MKV / x265 / EAC3 Engine (native browser codec support, server FFmpeg transcoding/remuxing readiness, video playback history/favorites).
4. Links, Brave & Google Browser (recent URLs, downloads, Chromium shell availability, shields/ads blocked, active streams/sessions).
5. Library, Storage & Issues (file counts, private vault lock state, IndexedDB/storage usage, any captured errors/warnings and exact next action if something needs attention).

Rules:
- Only cite real values present in the telemetry JSON. Never guess or fabricate numbers.
- If a metric is 0 or an engine hasn't been started yet (e.g., WebAudio not triggered until first play, or Browser session not opened yet), explain that plainly rather than treating idle states as broken.
- Keep your answer concise, practical, well-structured with plain headings/bullets, and friendly. No hype or internal developer code names.`;

  const contents = [
    ...history,
    {
      role: 'user' as const,
      parts: [
        {
          text: `Live Player Telemetry Snapshot:\n${JSON.stringify(fullContextPayload, null, 2)}\n\nUser Question: ${rawPrompt}`,
        },
      ],
    },
  ];

  const attemptOrder = [
    { model: PRIMARY_MODEL, delayMs: 0 },
    { model: PRIMARY_MODEL, delayMs: 500 },
    { model: FALLBACK_FREE_MODEL, delayMs: 250 },
    { model: FALLBACK_FREE_MODEL, delayMs: 800 },
  ];

  const wantsStream = req.body?.stream !== false;
  if (!wantsStream) {
    let lastErr: unknown = null;
    for (const step of attemptOrder) {
      if (step.delayMs > 0) await sleep(step.delayMs);
      try {
        const response = await ai.models.generateContent({
          model: step.model,
          contents,
          config: buildModelConfig(step.model, systemInstruction),
        });
        res.json({ ok: true, model: step.model, text: (response.text || '').trim() });
        return;
      } catch (err) {
        lastErr = err;
        if (!isTransientDemandError(err)) break;
      }
    }
    const info = formatGeminiError(lastErr);
    res.status(info.status).json({ error: info.message });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store');
  res.setHeader('Connection', 'keep-alive');

  let lastErr: unknown = null;
  for (const step of attemptOrder) {
    if (res.writableEnded) return;
    if (step.delayMs > 0) await sleep(step.delayMs);
    try {
      const stream = await ai.models.generateContentStream({
        model: step.model,
        contents,
        config: buildModelConfig(step.model, systemInstruction),
      });

      let emittedAny = false;
      for await (const chunk of stream) {
        if (res.writableEnded) return;
        const c = chunk as GenerateContentResponse;
        const delta = c.text || '';
        if (delta) {
          emittedAny = true;
          res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        }
      }
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ done: true, model: step.model })}\n\n`);
        res.end();
      }
      if (emittedAny || !res.writableEnded) return;
      return;
    } catch (err) {
      lastErr = err;
      if (!isTransientDemandError(err)) break;
    }
  }

  const info = formatGeminiError(lastErr);
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify({ error: info.message })}\n\n`);
    res.end();
  }
}
