import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Emits a service worker that precaches the exact files this build produced.
 *
 * Hand-rolled rather than vite-plugin-pwa: that toolchain needs Node 20 (it
 * reaches for a global `crypto`), and the whole caching story here is one
 * precache list with no API to think about — there is no server.
 */
function precacheServiceWorker(base: string): Plugin {
  return {
    name: 'gymapp-precache-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        // woff2 included: without the fonts cached, an offline launch falls back
        // to a system face and the whole design changes shape. Only woff2 — any
        // browser with a service worker has supported it for years, so the .woff
        // fallbacks are dead weight in the cache.
        .filter((name) => /\.(js|css|svg|html|woff2)$/.test(name))
        .map((name) => `${base}${name}`)
      const precache = [base, `${base}icon.svg`, `${base}manifest.webmanifest`, ...files].sort()
      // Cache name changes whenever the asset list does, which is what retires
      // the old cache on deploy.
      const version = hash(precache.join('|'))

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: serviceWorker(precache, version, base),
      })
    },
  }
}

function serviceWorker(precache: string[], version: string, base: string): string {
  return `// Generated at build time — do not edit.
const CACHE = 'gymapp-${version}'
const BASE = ${JSON.stringify(base)}
const PRECACHE = ${JSON.stringify(precache, null, 2)}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return

  // Navigations go to the network first so a new build is picked up, and fall
  // back to the cached shell when there is no connection at all.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(BASE, copy))
          return res
        })
        .catch(() => caches.match(BASE).then((r) => r || caches.match(BASE + 'index.html'))),
    )
    return
  }

  // Assets are content-hashed, so a cache hit can never be stale.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(request, copy))
          }
          return res
        }),
    ),
  )
})
`
}

/** Small deterministic string hash — no Date.now(), so builds are reproducible. */
function hash(input: string): string {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

/**
 * GitHub Pages project sites serve from /<repo>/, not the root, so the base has
 * to reach the service worker and its precache list too — an absolute "/asset.js"
 * would 404 there. Netlify, Vercel and a custom domain all serve at "/", the default.
 *
 *   VITE_BASE=/GymApp/ npm run build
 */
const base = normalizeBase(process.env.VITE_BASE ?? '/')

function normalizeBase(value: string): string {
  const withLeading = value.startsWith('/') ? value : `/${value}`
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`
}

export default defineConfig({
  base,
  plugins: [react(), precacheServiceWorker(base)],
})
