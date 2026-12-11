import { spawn } from 'child_process';
import dns from 'dns/promises';
import { EventEmitter } from 'events';
import type { Request, Response } from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { type BrowserContext, type CDPSession, type Page, chromium } from 'playwright-core';

export type BrowserProfileId = 'brave' | 'google';

interface DetectedMediaItem {
  url: string;
  kind: 'hls' | 'mp4' | 'video';
  contentType: string;
  title: string;
  pageUrl: string;
  detectedAt: number;
}

interface FocusedInputInfo {
  isInput: boolean;
  inputType: string;
  placeholder: string;
  value: string;
  label: string;
}

interface ManagedProfileSession {
  profile: BrowserProfileId;
  context: BrowserContext;
  pages: Page[];
  activePageIndex: number;
  cdp: CDPSession | null;
  cdpPage: Page | null;
  screencastSaver?: boolean;
  frameEmitter: EventEmitter;
  latestFrame: Buffer | null;
  frameSeq: number;
  blockedCount: number;
  viewport: { width: number; height: number; mode: 'desktop' | 'mobile' };
  detectedMedia: DetectedMediaItem[];
  lastActivityAt: number;
  historyUrls: string[];
  historyIdx: number;
}

const CHROMIUM_EXECUTABLE =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const PROFILE_ROOT = path.resolve('/tmp/nexus-browser-profiles');

const BRAVE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const GOOGLE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

// Common ad/tracker/popunder domains blocked when Brave Shields are active
const BRAVE_SHIELD_DOMAINS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'adnxs.com',
  'adsrvr.org',
  'adsterra.com',
  'popads.net',
  'popcash.net',
  'propellerads.com',
  'exoclick.com',
  'juicyads.com',
  'taboola.com',
  'outbrain.com',
  'scorecardresearch.com',
  'quantserve.com',
  'criteo.com',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'onclickads.net',
  'hilltopads.net',
  'trafficjunky.net',
  'mgid.com',
  'revcontent.com',
];

const sessions = new Map<BrowserProfileId, ManagedProfileSession>();
const launchLocks = new Map<BrowserProfileId, Promise<ManagedProfileSession>>();

export function parseProfileId(raw: unknown): BrowserProfileId {
  return raw === 'google' ? 'google' : 'brave';
}

function resolveProfileDir(profile: BrowserProfileId): string {
  fs.mkdirSync(PROFILE_ROOT, { recursive: true });
  const target = path.resolve(PROFILE_ROOT, profile);
  if (!target.startsWith(PROFILE_ROOT + path.sep)) {
    throw new Error('Invalid profile directory');
  }
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = clean.toLowerCase();
    if (lower === '::1' || lower === '::' || lower === '0:0:0:0:0:0:0:1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA fc00::/7
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (lower.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return isPrivateOrReservedIp(host);
  }
  return false;
}

export async function assertSafePublicUrl(rawUrl: string, resolveDns = false): Promise<URL> {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted.');
  }
  if (isBlockedHostname(parsed.hostname)) {
    throw new Error('Local or private network addresses cannot be accessed.');
  }
  if (resolveDns && net.isIP(parsed.hostname.replace(/^\[|\]$/g, '')) === 0) {
    try {
      const records = await dns.lookup(parsed.hostname, { all: true });
      if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
        throw new Error('Target resolves to a restricted network address.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('restricted network')) {
        throw err;
      }
      // Allow chromium's own resolver to fail gracefully if DNS lookup errors transiently
    }
  }
  return parsed;
}

function normalizeInputToUrl(rawInput: string, profile: BrowserProfileId): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return profile === 'brave' ? 'https://search.brave.com' : 'https://www.google.com';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(trimmed) && !/\s/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  const encoded = encodeURIComponent(trimmed);
  return profile === 'brave'
    ? `https://search.brave.com/search?q=${encoded}`
    : `https://www.google.com/search?q=${encoded}`;
}

function isBraveShieldBlocked(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    for (const bad of BRAVE_SHIELD_DOMAINS) {
      if (host === bad || host.endsWith('.' + bad)) return true;
    }
    if (/\/(popunder|popads|adserver|pagead)\b/i.test(u.pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function classifyMediaUrl(urlStr: string, contentType = ''): 'hls' | 'mp4' | 'video' | null {
  const lowerUrl = urlStr.toLowerCase();
  const lowerCt = contentType.toLowerCase();
  if (
    lowerUrl.includes('.m3u8') ||
    lowerCt.includes('mpegurl') ||
    lowerCt.includes('application/x-mpegurl')
  ) {
    return 'hls';
  }
  if (
    /\.(mp4|m4v|webm|mov)(\?|$|#)/i.test(lowerUrl) ||
    lowerCt.startsWith('video/')
  ) {
    return lowerUrl.includes('.webm') ? 'video' : 'mp4';
  }
  if (/\.(mkv|ts|mpd)(\?|$|#)/i.test(lowerUrl)) {
    return 'video';
  }
  return null;
}

function pushDetectedMedia(session: ManagedProfileSession, item: DetectedMediaItem): void {
  if (!/^https?:\/\//i.test(item.url)) return;
  if (isBlockedHostname(new URL(item.url).hostname)) return;
  if (item.url.startsWith('blob:')) return;
  const idx = session.detectedMedia.findIndex((m) => m.url === item.url);
  if (idx >= 0) {
    session.detectedMedia.splice(idx, 1);
  }
  session.detectedMedia.unshift(item);
  if (session.detectedMedia.length > 24) {
    session.detectedMedia.length = 24;
  }
}

function getActivePage(session: ManagedProfileSession): Page {
  session.pages = session.pages.filter((p) => !p.isClosed());
  if (session.pages.length === 0) {
    throw new Error('No open tabs');
  }
  if (session.activePageIndex < 0 || session.activePageIndex >= session.pages.length) {
    session.activePageIndex = session.pages.length - 1;
  }
  return session.pages[session.activePageIndex];
}

async function attachCdpScreencast(
  session: ManagedProfileSession,
  page: Page,
  opts?: { saver?: boolean },
): Promise<void> {
  const saver = Boolean(opts?.saver ?? session.screencastSaver);
  if (session.cdp && session.cdpPage === page && Boolean(session.screencastSaver) === saver) return;
  if (session.cdp) {
    try {
      await session.cdp.send('Page.stopScreencast');
      await session.cdp.detach();
    } catch {
      // ignore
    }
    session.cdp = null;
    session.cdpPage = null;
  }
  try {
    const client = await session.context.newCDPSession(page);
    session.cdp = client;
    session.cdpPage = page;
    session.screencastSaver = saver;
    const jpegQuality = saver ? 40 : 72;
    const everyNthFrame = saver ? 2 : 1;
    client.on('Page.screencastFrame', async (payload: { data: string; sessionId: number }) => {
      try {
        await client.send('Page.screencastFrameAck', { sessionId: payload.sessionId });
      } catch {
        // ignore closed session
      }
      const buf = Buffer.from(payload.data, 'base64');
      session.latestFrame = buf;
      session.frameSeq += 1;
      session.frameEmitter.emit('frame', buf);
    });
    await client.send('Page.startScreencast', {
      format: 'jpeg',
      quality: jpegQuality,
      maxWidth: session.viewport.width,
      maxHeight: session.viewport.height,
      everyNthFrame,
    });
    // Capture an initial snapshot immediately so the viewport never waits for first animation frame
    setTimeout(async () => {
      try {
        if (page.isClosed()) return;
        const snap = await page.screenshot({ type: 'jpeg', quality: jpegQuality });
        if (!session.latestFrame || session.frameSeq === 0) {
          session.latestFrame = snap;
          session.frameSeq += 1;
          session.frameEmitter.emit('frame', snap);
        }
      } catch {
        // ignore
      }
    }, 180);
  } catch {
    // ignore CDP detach races
  }
}

function wirePageListeners(session: ManagedProfileSession, page: Page): void {
  page.on('response', (resp) => {
    try {
      const url = resp.url();
      const ct = resp.headers()['content-type'] || '';
      const kind = classifyMediaUrl(url, ct);
      if (!kind) return;
      // Ignore tiny ad/tracking pixel or sub-chunk .ts segments when an .m3u8 already exists
      if (/\.ts(\?|$)/i.test(url)) return;
      void page
        .title()
        .catch(() => '')
        .then((title) => {
          pushDetectedMedia(session, {
            url,
            kind,
            contentType: ct || 'video/mp4',
            title: title || 'Detected Stream',
            pageUrl: page.url(),
            detectedAt: Date.now(),
          });
        });
    } catch {
      // ignore
    }
  });

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      const cur = frame.url();
      if (cur && cur !== 'about:blank') {
        const prev = session.historyUrls[session.historyIdx];
        if (prev !== cur) {
          session.historyUrls = session.historyUrls.slice(0, session.historyIdx + 1);
          session.historyUrls.push(cur);
          if (session.historyUrls.length > 60) session.historyUrls.shift();
          session.historyIdx = session.historyUrls.length - 1;
        }
      }
    }
  });

  page.on('close', () => {
    const idx = session.pages.indexOf(page);
    if (idx >= 0) {
      session.pages.splice(idx, 1);
      if (session.pages.length > 0) {
        session.activePageIndex = Math.max(0, Math.min(session.activePageIndex, session.pages.length - 1));
        void attachCdpScreencast(session, session.pages[session.activePageIndex]);
      }
    }
  });
}

async function getOrCreateSession(profile: BrowserProfileId): Promise<ManagedProfileSession> {
  const existing = sessions.get(profile);
  if (existing && existing.pages.some((p) => !p.isClosed())) {
    existing.lastActivityAt = Date.now();
    return existing;
  }
  const pendingLock = launchLocks.get(profile);
  if (pendingLock) return pendingLock;

  const task = (async () => {
    const userDataDir = resolveProfileDir(profile);
    const defaultVp = { width: 1080, height: 640, mode: 'desktop' as const };
    const context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: fs.existsSync(CHROMIUM_EXECUTABLE) ? CHROMIUM_EXECUTABLE : undefined,
      headless: true,
      viewport: { width: defaultVp.width, height: defaultVp.height },
      userAgent: profile === 'brave' ? BRAVE_UA : GOOGLE_UA,
      ignoreHTTPSErrors: true,
      acceptDownloads: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-blink-features=AutomationControlled',
      ],
    });

    await context.addInitScript(() => {
      try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      } catch {
        // ignore
      }
    });

    const pages = context.pages();
    const firstPage = pages.length > 0 ? pages[0] : await context.newPage();

    const session: ManagedProfileSession = {
      profile,
      context,
      pages: [firstPage, ...pages.slice(1)],
      activePageIndex: 0,
      cdp: null,
      cdpPage: null,
      frameEmitter: new EventEmitter(),
      latestFrame: null,
      frameSeq: 0,
      blockedCount: 0,
      viewport: defaultVp,
      detectedMedia: [],
      lastActivityAt: Date.now(),
      historyUrls: [],
      historyIdx: -1,
    };
    session.frameEmitter.setMaxListeners(20);

    // Request guard: block SSRF / private IPs on all profiles + block ad/tracker domains on Brave
    await context.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith('http://') || reqUrl.startsWith('https://')) {
        try {
          const parsed = new URL(reqUrl);
          if (isBlockedHostname(parsed.hostname)) {
            await route.abort();
            return;
          }
          if (profile === 'brave' && isBraveShieldBlocked(reqUrl)) {
            session.blockedCount += 1;
            await route.abort();
            return;
          }
        } catch {
          await route.abort();
          return;
        }
      } else if (reqUrl.startsWith('file:')) {
        await route.abort();
        return;
      }
      await route.continue();
    });

    wirePageListeners(session, firstPage);

    // Handle auth popups / player tabs opened via target="_blank" or window.open
    context.on('page', async (newPage) => {
      const url = newPage.url();
      if (profile === 'brave' && url && isBraveShieldBlocked(url)) {
        session.blockedCount += 1;
        await newPage.close().catch(() => {});
        return;
      }
      session.pages.push(newPage);
      wirePageListeners(session, newPage);
      session.activePageIndex = session.pages.length - 1;
      await newPage.setViewportSize({
        width: session.viewport.width,
        height: session.viewport.height,
      }).catch(() => {});
      await attachCdpScreencast(session, newPage);
    });

    const startUrl = profile === 'brave' ? 'https://search.brave.com' : 'https://www.google.com';
    if (!firstPage.url() || firstPage.url() === 'about:blank') {
      await firstPage.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    }
    await attachCdpScreencast(session, firstPage);
    sessions.set(profile, session);
    return session;
  })();

  launchLocks.set(profile, task);
  try {
    return await task;
  } finally {
    launchLocks.delete(profile);
  }
}

async function scanDomMediaAndInput(page: Page): Promise<{
  domVideos: Array<{ url: string; duration: number; paused: boolean }>;
  focusedInput: FocusedInputInfo;
}> {
  try {
    return await page.evaluate(() => {
      const domVideos: Array<{ url: string; duration: number; paused: boolean }> = [];
      document.querySelectorAll('video').forEach((v) => {
        const src = v.currentSrc || v.src || '';
        if (src && (src.startsWith('http://') || src.startsWith('https://'))) {
          domVideos.push({
            url: src,
            duration: Number.isFinite(v.duration) ? v.duration : 0,
            paused: Boolean(v.paused),
          });
        }
        v.querySelectorAll('source').forEach((s) => {
          const sSrc = s.src || '';
          if (sSrc && (sSrc.startsWith('http://') || sSrc.startsWith('https://'))) {
            domVideos.push({
              url: sSrc,
              duration: Number.isFinite(v.duration) ? v.duration : 0,
              paused: Boolean(v.paused),
            });
          }
        });
      });

      const el = document.activeElement as HTMLElement | null;
      let focusedInput: FocusedInputInfo = {
        isInput: false,
        inputType: 'text',
        placeholder: '',
        value: '',
        label: '',
      };
      if (el) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || el.isContentEditable) {
          const inp = el as HTMLInputElement;
          const t = tag === 'input' ? (inp.type || 'text').toLowerCase() : 'text';
          if (!['button', 'submit', 'checkbox', 'radio', 'file', 'hidden'].includes(t)) {
            focusedInput = {
              isInput: true,
              inputType: t,
              placeholder: inp.placeholder || inp.getAttribute('aria-label') || inp.name || 'Type text...',
              value: t === 'password' ? '' : tag === 'input' || tag === 'textarea' ? inp.value || '' : el.textContent || '',
              label: inp.getAttribute('aria-label') || inp.name || inp.placeholder || 'Field',
            };
          }
        }
      }
      return { domVideos, focusedInput };
    });
  } catch {
    return {
      domVideos: [],
      focusedInput: { isInput: false, inputType: 'text', placeholder: '', value: '', label: '' },
    };
  }
}

async function buildSessionStatePayload(session: ManagedProfileSession) {
  const page = getActivePage(session);
  const url = page.url();
  const title = await page.title().catch(() => url);
  const { domVideos, focusedInput } = await scanDomMediaAndInput(page);

  for (const dv of domVideos) {
    const kind = classifyMediaUrl(dv.url) || 'mp4';
    pushDetectedMedia(session, {
      url: dv.url,
      kind,
      contentType: kind === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4',
      title: title || 'Page Video Stream',
      pageUrl: url,
      detectedAt: Date.now(),
    });
  }

  let accountSites: string[] = [];
  try {
    const cookies = await session.context.cookies();
    const domains = new Set<string>();
    for (const c of cookies) {
      const clean = c.domain.replace(/^\./, '');
      if (clean && !isBraveShieldBlocked(`https://${clean}`)) {
        domains.add(clean);
      }
    }
    accountSites = Array.from(domains).slice(0, 12);
  } catch {
    // ignore
  }

  const tabs = await Promise.all(
    session.pages.map(async (p, idx) => ({
      index: idx,
      active: idx === session.activePageIndex,
      url: p.url(),
      title: (await p.title().catch(() => '')) || p.url() || 'New Tab',
    })),
  );

  return {
    ok: true,
    profile: session.profile,
    profileLabel: session.profile === 'brave' ? 'Brave Browser' : 'Google Browser',
    shieldsEnabled: session.profile === 'brave',
    blockedCount: session.blockedCount,
    url,
    title,
    canGoBack: session.historyIdx > 0,
    canGoForward: session.historyIdx >= 0 && session.historyIdx < session.historyUrls.length - 1,
    viewport: session.viewport,
    tabs,
    activeTabIndex: session.activePageIndex,
    detectedMedia: session.detectedMedia,
    accountSites,
    focusedInput,
  };
}

export async function handleBrowserSession(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.body?.profile || req.query.profile);
    const session = await getOrCreateSession(profile);
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (rawUrl) {
      const targetUrl = normalizeInputToUrl(rawUrl, profile);
      await assertSafePublicUrl(targetUrl, true);
      const page = getActivePage(session);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
      await attachCdpScreencast(session, page);
    }
    res.json(await buildSessionStatePayload(session));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start browser session.' });
  }
}

export async function handleBrowserState(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.query.profile || req.body?.profile);
    const session = await getOrCreateSession(profile);
    res.json(await buildSessionStatePayload(session));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Browser state unavailable.' });
  }
}

export async function handleBrowserNavigate(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.body?.profile);
    const raw = typeof req.body?.url === 'string' ? req.body.url : '';
    const targetUrl = normalizeInputToUrl(raw, profile);
    await assertSafePublicUrl(targetUrl, true);
    const session = await getOrCreateSession(profile);
    const page = getActivePage(session);
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
    await attachCdpScreencast(session, page);
    // Refresh snapshot quickly
    try {
      const snap = await page.screenshot({ type: 'jpeg', quality: 74 });
      session.latestFrame = snap;
      session.frameSeq += 1;
      session.frameEmitter.emit('frame', snap);
    } catch {
      // ignore
    }
    res.json(await buildSessionStatePayload(session));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Navigation failed.' });
  }
}

export async function handleBrowserViewport(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.body?.profile);
    const mode = req.body?.mode === 'mobile' ? 'mobile' : 'desktop';
    const session = await getOrCreateSession(profile);
    session.viewport =
      mode === 'mobile'
        ? { width: 430, height: 760, mode: 'mobile' }
        : { width: 1080, height: 640, mode: 'desktop' };
    const page = getActivePage(session);
    await page.setViewportSize({
      width: session.viewport.width,
      height: session.viewport.height,
    });
    if (session.cdp) {
      await session.cdp.send('Page.stopScreencast').catch(() => {});
      await session.cdp.detach().catch(() => {});
      session.cdp = null;
      session.cdpPage = null;
    }
    await attachCdpScreencast(session, page);
    res.json(await buildSessionStatePayload(session));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to resize viewport.' });
  }
}

export async function handleBrowserInput(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.body?.profile);
    const action = String(req.body?.action || '');
    const session = await getOrCreateSession(profile);
    let page = getActivePage(session);

    if (action === 'click') {
      const xNorm = Math.max(0, Math.min(1, Number(req.body?.xNorm) || 0));
      const yNorm = Math.max(0, Math.min(1, Number(req.body?.yNorm) || 0));
      const x = Math.round(xNorm * session.viewport.width);
      const y = Math.round(yNorm * session.viewport.height);
      await page.mouse.click(x, y);
      await page.waitForTimeout(90);
      page = getActivePage(session);
    } else if (action === 'wheel') {
      const dx = Number(req.body?.deltaX) || 0;
      const dy = Number(req.body?.deltaY) || 0;
      await page.mouse.move(Math.round(session.viewport.width / 2), Math.round(session.viewport.height / 2));
      await page.mouse.wheel(dx, dy);
    } else if (action === 'set-text') {
      const value = typeof req.body?.value === 'string' ? req.body.value : '';
      const submit = Boolean(req.body?.submit);
      await page.evaluate((text) => {
        const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
        if (!el) return;
        const tag = el.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'input' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc && desc.set) desc.set.call(el, text);
          else (el as HTMLInputElement).value = text;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (el.isContentEditable) {
          el.textContent = text;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }, value);
      if (submit) {
        await page.keyboard.press('Enter');
        await page.waitForTimeout(250);
      }
    } else if (action === 'type') {
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      if (text) {
        await page.keyboard.type(text);
      }
    } else if (action === 'key') {
      const key = typeof req.body?.key === 'string' ? req.body.key.slice(0, 32) : '';
      if (key) {
        await page.keyboard.press(key);
        if (key === 'Enter') await page.waitForTimeout(200);
      }
    } else if (action === 'back') {
      if (session.historyIdx > 0) {
        session.historyIdx -= 1;
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
      }
    } else if (action === 'forward') {
      if (session.historyIdx < session.historyUrls.length - 1) {
        session.historyIdx += 1;
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
      }
    } else if (action === 'reload') {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    } else if (action === 'new-tab') {
      const newPage = await session.context.newPage();
      await newPage.setViewportSize({ width: session.viewport.width, height: session.viewport.height });
      session.pages.push(newPage);
      wirePageListeners(session, newPage);
      session.activePageIndex = session.pages.length - 1;
      await attachCdpScreencast(session, newPage);
      const startUrl = profile === 'brave' ? 'https://search.brave.com' : 'https://www.google.com';
      await newPage.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    } else if (action === 'switch-tab') {
      const idx = Number(req.body?.tabIndex);
      if (Number.isInteger(idx) && idx >= 0 && idx < session.pages.length) {
        session.activePageIndex = idx;
        page = session.pages[idx];
        await attachCdpScreencast(session, page);
      }
    } else if (action === 'close-tab') {
      const idx = Number(req.body?.tabIndex);
      if (session.pages.length > 1 && Number.isInteger(idx) && idx >= 0 && idx < session.pages.length) {
        const target = session.pages[idx];
        await target.close().catch(() => {});
      }
    }

    try {
      const snap = await getActivePage(session).screenshot({ type: 'jpeg', quality: 74 });
      session.latestFrame = snap;
      session.frameSeq += 1;
      session.frameEmitter.emit('frame', snap);
    } catch {
      // ignore
    }

    res.json(await buildSessionStatePayload(session));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Input action failed.' });
  }
}

export async function handleBrowserClearData(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.body?.profile);
    const existing = sessions.get(profile);
    if (existing) {
      if (existing.cdp) {
        await existing.cdp.send('Page.stopScreencast').catch(() => {});
        await existing.cdp.detach().catch(() => {});
      }
      await existing.context.close().catch(() => {});
      sessions.delete(profile);
    }
    const dir = resolveProfileDir(profile);
    fs.rmSync(dir, { recursive: true, force: true });
    const fresh = await getOrCreateSession(profile);
    res.json(await buildSessionStatePayload(fresh));
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to clear browser profile.' });
  }
}

export async function handleBrowserMjpeg(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.params.profile || req.query.profile);
    const saver = req.query.saver === '1';
    const session = await getOrCreateSession(profile);
    const activePage = getActivePage(session);
    await attachCdpScreencast(session, activePage, { saver });
    const boundary = 'nexusframe';

    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${boundary}`,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Connection: 'keep-alive',
    });

    const writeFrame = (buf: Buffer) => {
      if (res.writableEnded) return;
      res.write(`--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`);
      res.write(buf);
      res.write('\r\n');
    };

    if (session.latestFrame) {
      writeFrame(session.latestFrame);
    } else {
      try {
        const snap = await activePage.screenshot({ type: 'jpeg', quality: saver ? 40 : 72 });
        session.latestFrame = snap;
        writeFrame(snap);
      } catch {
        // ignore
      }
    }

    const onFrame = (buf: Buffer) => writeFrame(buf);
    session.frameEmitter.on('frame', onFrame);

    req.on('close', () => {
      session.frameEmitter.off('frame', onFrame);
      if (session.frameEmitter.listenerCount('frame') === 0 && session.cdp) {
        const cdp = session.cdp;
        session.cdp = null;
        session.cdpPage = null;
        void cdp.send('Page.stopScreencast').catch(() => {});
        void cdp.detach().catch(() => {});
      }
    });
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Stream unavailable' });
    }
  }
}

export async function handleBrowserFrame(req: Request, res: Response): Promise<void> {
  try {
    const profile = parseProfileId(req.params.profile || req.query.profile);
    const session = await getOrCreateSession(profile);
    let buf = session.latestFrame;
    if (!buf) {
      buf = await getActivePage(session).screenshot({ type: 'jpeg', quality: 74 });
      session.latestFrame = buf;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Frame capture failed' });
  }
}

export async function getSessionRequestHeaders(profile: BrowserProfileId, targetUrl: URL): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'User-Agent': profile === 'brave' ? BRAVE_UA : GOOGLE_UA,
  };
  const session = sessions.get(profile);
  if (session) {
    try {
      const page = getActivePage(session);
      const pageUrl = page.url();
      if (pageUrl && pageUrl.startsWith('http')) {
        headers.Referer = pageUrl;
      }
      const cookies = await session.context.cookies(targetUrl.origin);
      if (cookies.length > 0) {
        headers.Cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      }
    } catch {
      // ignore cookie/referer lookup errors
    }
  }
  return headers;
}

export async function extractMediaFromPageWithPlaywright(
  targetUrl: URL,
  profile: BrowserProfileId,
): Promise<{
  title: string;
  pageUrl: string;
  thumbnail?: string;
  candidates: Array<{ url: string; kind: 'hls' | 'mp4' | 'video'; contentType: string; width?: number; height?: number }>;
}> {
  const session = await getOrCreateSession(profile);
  const page = await session.context.newPage();
  const captured = new Map<string, { url: string; kind: 'hls' | 'mp4' | 'video'; contentType: string }>();

  page.on('response', (resp) => {
    try {
      const u = resp.url();
      if (!/^https?:\/\//i.test(u) || u.startsWith('blob:')) return;
      if (isBlockedHostname(new URL(u).hostname)) return;
      if (/\.ts(\?|$)/i.test(u)) return;
      const ct = resp.headers()['content-type'] || '';
      const kind = classifyMediaUrl(u, ct);
      if (kind && !captured.has(u)) {
        captured.set(u, { url: u, kind, contentType: ct || (kind === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4') });
      }
    } catch {
      // ignore
    }
  });

  try {
    await page.setViewportSize({ width: 1280, height: 720 }).catch(() => {});
    await page.goto(targetUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 18000 }).catch(() => {});
    await page.waitForTimeout(1600);

    // Trigger playback if an HTML5 player is paused waiting for click
    await page
      .evaluate(() => {
        const vids = Array.from(document.querySelectorAll('video'));
        for (const v of vids) {
          try {
            v.muted = true;
            void v.play?.().catch(() => {});
          } catch {
            // ignore
          }
        }
        const playBtn = document.querySelector(
          'button[aria-label*="play" i], [class*="play-button" i], [class*="vjs-big-play-button" i], .jw-display-icon-container',
        ) as HTMLElement | null;
        playBtn?.click?.();
      })
      .catch(() => {});

    await page.waitForTimeout(2200);

    const domData = await page
      .evaluate(() => {
        const title =
          document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
          document.title ||
          '';
        const thumbnail =
          document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
          document.querySelector('video')?.getAttribute('poster') ||
          '';
        const urls: Array<{ url: string; width?: number; height?: number }> = [];
        const add = (u: string | null | undefined, width?: number, height?: number) => {
          if (u && /^https?:\/\//i.test(u)) urls.push({ url: u, width, height });
        };
        document.querySelectorAll('video').forEach((v) => {
          const w = v.videoWidth || undefined;
          const h = v.videoHeight || undefined;
          add(v.currentSrc || v.src, w, h);
          v.querySelectorAll('source').forEach((s) => add(s.src, w, h));
        });
        for (const sel of [
          'meta[property="og:video:secure_url"]',
          'meta[property="og:video:url"]',
          'meta[property="og:video"]',
          'meta[name="twitter:player:stream"]',
        ]) {
          add(document.querySelector(sel)?.getAttribute('content'));
        }
        return { title, thumbnail, urls };
      })
      .catch(() => ({ title: '', thumbnail: '', urls: [] as Array<{ url: string; width?: number; height?: number }> }));

    const out: Array<{
      url: string;
      kind: 'hls' | 'mp4' | 'video';
      contentType: string;
      width?: number;
      height?: number;
    }> = [];
    const seen = new Set<string>();

    for (const item of captured.values()) {
      seen.add(item.url);
      out.push(item);
    }
    for (const d of domData.urls) {
      if (seen.has(d.url)) continue;
      try {
        if (isBlockedHostname(new URL(d.url).hostname)) continue;
      } catch {
        continue;
      }
      const kind = classifyMediaUrl(d.url) || 'mp4';
      seen.add(d.url);
      out.push({
        url: d.url,
        kind,
        contentType: kind === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4',
        width: d.width,
        height: d.height,
      });
    }

    return {
      title: domData.title || targetUrl.hostname,
      pageUrl: page.url() || targetUrl.toString(),
      thumbnail: domData.thumbnail || undefined,
      candidates: out,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

export async function handleProxyVideoStream(req: Request, res: Response): Promise<void> {
  const rawUrl = String(req.query.url || '').trim();
  const profile = parseProfileId(req.query.profile);
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing stream URL.' });
    return;
  }

  let targetUrl: URL;
  try {
    targetUrl = await assertSafePublicUrl(rawUrl, true);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid stream URL.' });
    return;
  }

  // If URL is an HLS manifest (.m3u8), delegate to FFmpeg live remuxer so <video> plays with full audio
  if (/\.m3u8(\?|$)/i.test(targetUrl.pathname + targetUrl.search)) {
    await streamHlsWithFfmpeg(targetUrl, profile, req, res, false);
    return;
  }

  const abortCtrl = new AbortController();
  req.on('close', () => abortCtrl.abort());

  try {
    const reqHeaders = await getSessionRequestHeaders(profile, targetUrl);
    if (req.headers.range) {
      reqHeaders.Range = String(req.headers.range);
    }

    const upstream = await fetch(targetUrl.toString(), {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: reqHeaders,
      redirect: 'follow',
      signal: abortCtrl.signal,
    });

    if (upstream.url) {
      await assertSafePublicUrl(upstream.url, false);
    }

    const ct = upstream.headers.get('content-type') || 'video/mp4';
    if (/mpegurl/i.test(ct)) {
      await streamHlsWithFfmpeg(targetUrl, profile, req, res, false);
      return;
    }

    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.download === '1') {
      const base = path.basename(targetUrl.pathname) || 'nexus-video.mp4';
      const safeName = base.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    }

    if (!upstream.body || req.method === 'HEAD') {
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.writableEnded) {
        await reader.cancel();
        break;
      }
      if (!res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => res.once('drain', resolve));
      }
    }
    res.end();
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError' || res.writableEnded) return;
    if (!res.headersSent) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to stream video URL.' });
    } else {
      res.end();
    }
  }
}

async function streamHlsWithFfmpeg(
  targetUrl: URL,
  profile: BrowserProfileId,
  req: Request,
  res: Response,
  asDownload: boolean,
): Promise<void> {
  const hdrs = await getSessionRequestHeaders(profile, targetUrl);
  const hdrLines = Object.entries(hdrs)
    .map(([k, v]) => `${k}: ${v.replace(/[\r\n]+/g, ' ')}`)
    .join('\r\n');

  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');
  if (asDownload) {
    res.setHeader('Content-Disposition', 'attachment; filename="nexus-stream.mp4"');
  }

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(hdrLines ? ['-headers', hdrLines + '\r\n'] : []),
    '-i',
    targetUrl.toString(),
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ac',
    '2',
    '-movflags',
    'frag_keyframe+empty_moov+default_base_moof',
    '-f',
    'mp4',
    'pipe:1',
  ];

  const proc = spawn('/usr/bin/ffmpeg', args, { shell: false });
  proc.stdout.pipe(res);
  req.on('close', () => {
    if (!proc.killed) proc.kill('SIGKILL');
  });
  proc.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
}

export async function handleDownloadStream(req: Request, res: Response): Promise<void> {
  req.query.download = '1';
  const rawUrl = String(req.query.url || '').trim();
  const profile = parseProfileId(req.query.profile);
  try {
    const targetUrl = await assertSafePublicUrl(rawUrl, true);
    if (/\.m3u8(\?|$)/i.test(targetUrl.pathname + targetUrl.search)) {
      await streamHlsWithFfmpeg(targetUrl, profile, req, res, true);
      return;
    }
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid download URL.' });
    return;
  }
  await handleProxyVideoStream(req, res);
}

/**
 * Inspects a pasted URL to tell the client if it's a direct video/HLS stream or a webpage to browse.
 */
export async function handleResolveLink(req: Request, res: Response): Promise<void> {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const profile = parseProfileId(req.body?.profile);
  if (!rawUrl) {
    res.status(400).json({ error: 'Please enter a valid HTTP or HTTPS URL.' });
    return;
  }
  try {
    const normalized = normalizeInputToUrl(rawUrl, profile);
    const targetUrl = await assertSafePublicUrl(normalized, true);
    const directKind = classifyMediaUrl(targetUrl.toString());
    if (directKind) {
      res.json({
        mode: 'stream',
        kind: directKind,
        url: targetUrl.toString(),
        title: path.basename(targetUrl.pathname) || targetUrl.hostname,
      });
      return;
    }

    // Quick HEAD check for video content-type
    try {
      const hdrs = await getSessionRequestHeaders(profile, targetUrl);
      const headRes = await fetch(targetUrl.toString(), {
        method: 'HEAD',
        headers: hdrs,
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
      });
      if (headRes.url) await assertSafePublicUrl(headRes.url, false);
      const ct = headRes.headers.get('content-type') || '';
      const ctKind = classifyMediaUrl(headRes.url || targetUrl.toString(), ct);
      if (ctKind) {
        res.json({
          mode: 'stream',
          kind: ctKind,
          url: headRes.url || targetUrl.toString(),
          title: path.basename(targetUrl.pathname) || targetUrl.hostname,
        });
        return;
      }
    } catch {
      // Fall back to webpage mode cleanly
    }

    res.json({
      mode: 'site',
      kind: 'site',
      url: targetUrl.toString(),
      title: targetUrl.hostname,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid URL.' });
  }
}

export function getBrowserDiagnosticsSummary() {
  const out: Record<string, unknown> = {
    chromiumAvailable: fs.existsSync(CHROMIUM_EXECUTABLE),
    activeSessions: [],
  };
  for (const [prof, sess] of sessions.entries()) {
    const activeTabs = sess.pages.filter((p) => !p.isClosed());
    let curUrl = '';
    try {
      curUrl = activeTabs[sess.activePageIndex]?.url() || '';
    } catch {
      // ignore
    }
    (out.activeSessions as Array<Record<string, unknown>>).push({
      profile: prof,
      openTabs: activeTabs.length,
      activeUrl: curUrl,
      shieldsBlockedCount: sess.blockedCount,
      detectedMediaCount: sess.detectedMedia.length,
      viewport: sess.viewport,
    });
  }
  return out;
}

