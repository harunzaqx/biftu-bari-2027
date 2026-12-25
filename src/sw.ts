/// <reference types="vite/client" />

interface PrecacheManifestItem {
  url: string;
  revision?: string | null;
}

declare const __BB_BUILD_VERSION__: string | undefined;

declare global {
  interface Window {
    __WB_MANIFEST?: Array<PrecacheManifestItem | string>;
  }
}

interface SWExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SWFetchEvent extends SWExtendableEvent {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface SWMessageEvent extends SWExtendableEvent {
  data?: {type?: string} | null;
}

interface SWClients {
  claim(): Promise<void>;
}

interface ServiceWorkerScopeMinimal {
  location: Location;
  clients: SWClients;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install', listener: (event: SWExtendableEvent) => void): void;
  addEventListener(type: 'activate', listener: (event: SWExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: SWFetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: SWMessageEvent) => void): void;
}

const sw = self as unknown as ServiceWorkerScopeMinimal;
const RAW_MANIFEST = self.__WB_MANIFEST || [];
const NETWORK_RACE_TIMEOUT_MS = 1000;

const MANIFEST_URLS: string[] = Array.from(
  new Set(
    RAW_MANIFEST.map((entry) => {
      const rawUrl = typeof entry === 'string' ? entry : entry.url;
      return rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    }),
  ),
);

function computeManifestVersion(entries: Array<PrecacheManifestItem | string>): string {
  let hash = 2166136261;
  for (const entry of entries) {
    const str =
      typeof entry === 'string'
        ? entry
        : `${entry.url}:${entry.revision ?? 'none'}`;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return (hash >>> 0).toString(36);
}

const BUILD_TAG =
  typeof __BB_BUILD_VERSION__ === 'string' && __BB_BUILD_VERSION__.trim()
    ? __BB_BUILD_VERSION__.trim()
    : 'runtime';
const CACHE_NAME = `biftu-bari-sw-v2027-${BUILD_TAG}-${computeManifestVersion(RAW_MANIFEST)}`;
const FONT_CACHE_NAME = 'biftu-bari-google-fonts-v1';
const DEFAULT_FONT_STYLESHEETS = [
  'https://fonts.googleapis.com/css2?family=Noto+Sans+Ethiopic:wght@400;500;600;700&display=swap',
];

function isCacheableResponse(res: Response | null | undefined): res is Response {
  return Boolean(
    res &&
      res.ok &&
      res.status >= 200 &&
      res.status < 300 &&
      (res.type === 'basic' || res.type === 'default'),
  );
}

function isCacheableFontResponse(res: Response | null | undefined): res is Response {
  return Boolean(
    res && (res.type === 'opaque' || (res.ok && res.status >= 200 && res.status < 300)),
  );
}

function isGoogleFontUrl(url: URL): boolean {
  return (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

function isHtmlOrManifestRequest(request: Request, url: URL): boolean {
  return (
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/manifest.json'
  );
}

function isImmutableBundle(url: URL): boolean {
  return url.pathname.startsWith('/assets/');
}

function isNetworkFirstAsset(request: Request, url: URL): boolean {
  if (isImmutableBundle(url)) return false;
  return isHtmlOrManifestRequest(request, url);
}

async function matchCached(
  cache: Cache,
  request: Request,
  isNavigate: boolean,
): Promise<Response | undefined> {
  const direct = await cache.match(request, {ignoreSearch: isNavigate});
  if (direct) return direct;
  try {
    const reqUrl = new URL(request.url);
    const byPath = await cache.match(reqUrl.pathname, {ignoreSearch: true});
    if (byPath) return byPath;
  } catch {
    // ignore URL parse error
  }
  if (isNavigate) {
    return (await cache.match('/index.html')) || (await cache.match('/'));
  }
  return undefined;
}

/**
 * Race network fetch with a 1s timeout strictly for HTML navigation and manifest.
 * - Online & fast (<1s): return fresh network response and update cache.
 * - Offline, failed, or slower than 1s: return cached copy immediately and
 *   refresh the cache silently in the background via event.waitUntil.
 * - Never caches failed or non-2xx responses.
 */
async function networkFirstWithTimeout(
  event: SWFetchEvent,
  request: Request,
  url: URL,
): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  const isNavigate = request.mode === 'navigate';
  const htmlOrManifest = isHtmlOrManifestRequest(request, url);
  const cacheTarget = isNavigate ? new Request('/index.html') : request;

  const networkPromise: Promise<Response | null> = fetch(
    htmlOrManifest
      ? new Request(request.url, {cache: 'no-store', credentials: 'same-origin'})
      : request,
  )
    .then(async (res) => {
      if (isCacheableResponse(res)) {
        try {
          await cache.put(cacheTarget, res.clone());
        } catch {
          // ignore cache quota errors
        }
      }
      return res;
    })
    .catch(() => null);

  // Keep the background refresh alive even if we respond early from cache
  event.waitUntil(networkPromise.then(() => undefined));

  const cached = await matchCached(cache, request, isNavigate);

  if (cached) {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const timeoutMarker = Symbol('timeout');
    try {
      const winner = await Promise.race<Response | null | typeof timeoutMarker>([
        networkPromise,
        new Promise<typeof timeoutMarker>((resolve) => {
          timerId = setTimeout(() => resolve(timeoutMarker), NETWORK_RACE_TIMEOUT_MS);
        }),
      ]);
      if (winner === timeoutMarker || !winner || !winner.ok) {
        return cached;
      }
      return winner;
    } finally {
      if (timerId !== null) clearTimeout(timerId);
    }
  }

  // No cached copy yet (first-ever visit): wait for network response
  const fresh = await networkPromise;
  if (fresh) return fresh;
  throw new Error('Offline and resource not cached.');
}

async function staleWhileRevalidate(event: SWFetchEvent, request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  const cached =
    (await cache.match(request)) ||
    (await matchCached(cache, request, false));

  const networkPromise = fetch(request)
    .then(async (res) => {
      if (isCacheableResponse(res)) {
        try {
          await cache.put(request, res.clone());
        } catch {
          // ignore cache quota errors
        }
      }
      return res;
    })
    .catch(() => null);

  event.waitUntil(networkPromise.then(() => undefined));

  if (cached) {
    return cached;
  }
  const network = await networkPromise;
  if (network) return network;
  throw new Error('Offline and static asset not cached.');
}

async function cacheFirstFont(event: SWFetchEvent, request: Request): Promise<Response> {
  const cache = await caches.open(FONT_CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  const networkPromise = fetch(request)
    .then(async (res) => {
      if (isCacheableFontResponse(res)) {
        try {
          await cache.put(request, res.clone());
        } catch {
          // ignore cache quota errors
        }
      }
      return res;
    })
    .catch(() => null);
  event.waitUntil(networkPromise.then(() => undefined));
  const fresh = await networkPromise;
  if (fresh) return fresh;
  return new Response('', {status: 504, statusText: 'Font unavailable offline'});
}

function extractTagAttr(attrs: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(attrs);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
}

function discoverAssetUrlsFromHtml(html: string): {
  sameOriginAssets: string[];
  fontStylesheets: string[];
} {
  const sameOriginAssets = new Set<string>();
  const fontStylesheets = new Set<string>(DEFAULT_FONT_STYLESHEETS);

  const addResolvedAsset = (rawUrl: string, relLower = ''): void => {
    if (
      !rawUrl ||
      rawUrl.startsWith('data:') ||
      rawUrl.startsWith('mailto:') ||
      rawUrl.startsWith('#')
    ) {
      return;
    }
    try {
      const resolved = new URL(rawUrl, sw.location.origin);
      if (resolved.origin === sw.location.origin) {
        if (resolved.pathname !== '/sw.js' && resolved.pathname !== '/registerSW.js') {
          sameOriginAssets.add(`${resolved.pathname}${resolved.search}`);
        }
      } else if (
        resolved.hostname === 'fonts.googleapis.com' &&
        (relLower.includes('stylesheet') || resolved.pathname.startsWith('/css'))
      ) {
        fontStylesheets.add(resolved.href);
      }
    } catch {
      // ignore malformed URLs
    }
  };

  const scriptRegex = /<script\b([^>]*)>/gi;
  let scriptMatch: RegExpExecArray | null;
  while ((scriptMatch = scriptRegex.exec(html)) !== null) {
    const src = extractTagAttr(scriptMatch[1] || '', 'src');
    if (src) addResolvedAsset(src);
  }

  const linkRegex = /<link\b([^>]*)>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkRegex.exec(html)) !== null) {
    const attrs = linkMatch[1] || '';
    const relLower = extractTagAttr(attrs, 'rel').toLowerCase();
    if (relLower === 'preconnect' || relLower === 'dns-prefetch' || relLower === 'canonical') {
      continue;
    }
    const href = extractTagAttr(attrs, 'href');
    if (href) {
      addResolvedAsset(href, relLower);
    }
  }

  return {
    sameOriginAssets: Array.from(sameOriginAssets),
    fontStylesheets: Array.from(fontStylesheets),
  };
}

async function warmGoogleFonts(fontStylesheets: string[]): Promise<void> {
  if (fontStylesheets.length === 0) return;
  const fontCache = await caches.open(FONT_CACHE_NAME);
  const woffUrls = new Set<string>();

  await Promise.allSettled(
    fontStylesheets.map(async (cssUrl) => {
      try {
        const res = await fetch(cssUrl);
        if (!isCacheableFontResponse(res)) return;
        const cloneForText = res.clone();
        await fontCache.put(cssUrl, res);
        if (cloneForText.type !== 'opaque') {
          const cssText = await cloneForText.text();
          const urlRegex = /url\(\s*(?:(["'])(https:\/\/fonts\.gstatic\.com\/[^)"']+)\1|(https:\/\/fonts\.gstatic\.com\/[^)"'\s]+))\s*\)/gi;
          let m: RegExpExecArray | null;
          while ((m = urlRegex.exec(cssText)) !== null) {
            const foundUrl = m[2] || m[3];
            if (foundUrl) woffUrls.add(foundUrl);
          }
        }
      } catch {
        // Never block SW install if Google Fonts are unreachable
      }
    }),
  );

  if (woffUrls.size === 0) return;
  await Promise.allSettled(
    Array.from(woffUrls).map(async (fontUrl) => {
      try {
        const res = await fetch(fontUrl);
        if (isCacheableFontResponse(res)) {
          await fontCache.put(fontUrl, res);
        }
      } catch {
        // ignore individual font download errors
      }
    }),
  );
}

sw.addEventListener('install', (event) => {
  void sw.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const urlsToWarm = new Set<string>(['/', '/index.html', '/manifest.webmanifest']);
      for (const u of MANIFEST_URLS) {
        urlsToWarm.add(u);
      }

      let discoveredFonts: string[] = [...DEFAULT_FONT_STYLESHEETS];
      try {
        const indexRes = await fetch('/index.html', {cache: 'reload'});
        if (isCacheableResponse(indexRes)) {
          const htmlText = await indexRes.clone().text();
          await cache.put('/index.html', indexRes.clone());
          await cache.put('/', indexRes);
          const discovered = discoverAssetUrlsFromHtml(htmlText);
          for (const assetUrl of discovered.sameOriginAssets) {
            urlsToWarm.add(assetUrl);
          }
          discoveredFonts = discovered.fontStylesheets;
        }
      } catch {
        // Fall back to MANIFEST_URLS if /index.html fetch fails
      }

      await Promise.allSettled(
        Array.from(urlsToWarm).map(async (assetUrl) => {
          try {
            if (assetUrl === '/index.html' || assetUrl === '/') {
              const existing = await cache.match(assetUrl);
              if (existing) return;
            }
            const res = await fetch(assetUrl, {cache: 'reload'});
            if (isCacheableResponse(res)) {
              await cache.put(assetUrl, res);
            }
          } catch {
            // Keep install resilient when an optional asset fails offline
          }
        }),
      );

      await warmGoogleFonts(discoveredFonts);
    })(),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Only remove stale Cache Storage entries; keep current bundle + font caches.
      // Never touch indexedDB or localStorage.
      const existingCaches = await caches.keys();
      await Promise.all(
        existingCaches
          .filter((name) => name !== CACHE_NAME && name !== FONT_CACHE_NAME)
          .map((oldName) => caches.delete(oldName)),
      );
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
  }
});

sw.addEventListener('fetch', (event) => {
  const {request} = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (isGoogleFontUrl(url)) {
    event.respondWith(cacheFirstFont(event, request));
    return;
  }

  if (url.origin !== sw.location.origin) return;
  if (url.pathname === '/sw.js' || url.pathname === '/registerSW.js') return;
  if (url.pathname.startsWith('/api/')) return;

  if (isNetworkFirstAsset(request, url)) {
    event.respondWith(networkFirstWithTimeout(event, request, url));
    return;
  }

  // Immutable /assets/* bundles and static assets serve cache-first (0ms offline & online)
  event.respondWith(staleWhileRevalidate(event, request));
});
