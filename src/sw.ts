/// <reference types="vite/client" />

interface PrecacheManifestItem {
  url: string;
  revision?: string | null;
}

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
  return `biftu-bari-sw-${(hash >>> 0).toString(36)}`;
}

const CACHE_NAME = computeManifestVersion(RAW_MANIFEST);

function isNetworkFirstAsset(request: Request, url: URL): boolean {
  if (request.mode === 'navigate') return true;
  if (
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    url.pathname.endsWith('.html')
  ) {
    return true;
  }
  if (
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/manifest.json'
  ) {
    return true;
  }
  if (request.destination === 'script' || request.destination === 'style') {
    return true;
  }
  if (/\.(?:js|mjs|css)$/i.test(url.pathname)) {
    return true;
  }
  return false;
}

async function networkFirst(request: Request, url: URL): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  try {
    const isHtmlOrManifest =
      request.mode === 'navigate' ||
      url.pathname === '/' ||
      url.pathname.endsWith('.html') ||
      url.pathname === '/manifest.webmanifest' ||
      url.pathname === '/manifest.json';

    const networkResponse = await fetch(
      isHtmlOrManifest
        ? new Request(request.url, {cache: 'no-store', credentials: 'same-origin'})
        : request,
    );

    if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
      const cacheTarget =
        request.mode === 'navigate' ? new Request('/index.html') : request;
      void cache.put(cacheTarget, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cached =
      (await cache.match(request, {ignoreSearch: request.mode === 'navigate'})) ||
      (request.mode === 'navigate' ? await cache.match('/index.html') : undefined) ||
      (request.mode === 'navigate' ? await cache.match('/') : undefined);
    if (cached) return cached;
    throw new Error('Offline and resource not cached.');
  }
}

async function staleWhileRevalidate(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((res) => {
      if (res && res.ok && res.type === 'basic') {
        void cache.put(request, res.clone());
      }
      return res;
    })
    .catch(() => null);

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
            if (res.ok) {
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
    event.respondWith(networkFirst(request, url));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
