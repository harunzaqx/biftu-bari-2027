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

function isCacheableResponse(res: Response | null | undefined): res is Response {
  return Boolean(
    res &&
      res.ok &&
      res.status >= 200 &&
      res.status < 300 &&
      (res.type === 'basic' || res.type === 'default'),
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

function isNetworkFirstAsset(request: Request, url: URL): boolean {
  if (isHtmlOrManifestRequest(request, url)) return true;
  if (request.destination === 'script' || request.destination === 'style') {
    return true;
  }
  if (/\.(?:js|mjs|css)$/i.test(url.pathname)) {
    return true;
  }
  return false;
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
 * Race network fetch with a 1s timeout for HTML, manifest, JS, and CSS.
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
  const cached = await cache.match(request);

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

sw.addEventListener('install', (event) => {
  void sw.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const urlsToWarm =
        MANIFEST_URLS.length > 0
          ? MANIFEST_URLS
          : ['/', '/index.html', '/manifest.webmanifest'];
      await Promise.allSettled(
        urlsToWarm.map(async (assetUrl) => {
          try {
            const res = await fetch(assetUrl, {cache: 'reload'});
            if (isCacheableResponse(res)) {
              await cache.put(assetUrl, res);
            }
          } catch {
            // Keep install resilient when an optional asset fails offline
          }
        }),
      );
    })(),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Only remove stale Cache Storage entries; never touch indexedDB or localStorage
      const existingCaches = await caches.keys();
      await Promise.all(
        existingCaches
          .filter((name) => name !== CACHE_NAME)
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
  if (url.origin !== sw.location.origin) return;
  if (url.pathname === '/sw.js' || url.pathname === '/registerSW.js') return;
  if (url.pathname.startsWith('/api/')) return;

  if (isNetworkFirstAsset(request, url)) {
    event.respondWith(networkFirstWithTimeout(event, request, url));
    return;
  }

  event.respondWith(staleWhileRevalidate(event, request));
});
