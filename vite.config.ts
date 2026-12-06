import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

export default defineConfig(({ mode }) => ({
  root: resolve('web'),
  envDir: resolve('.'),
  base: '/',
  define: {
    'import.meta.env.VITE_NATIVE_API': JSON.stringify(
      loadEnv(mode, process.cwd(), 'VITE_').VITE_NATIVE_API ?? '',
    ),
  },
  build: { outDir: resolve('dist'), emptyOutDir: true, chunkSizeWarningLimit: 650 },
  plugins: [
    {
      name: 'instalacija-inventara',
      generateBundle(_options, bundle) {
        const files = [
          '/',
          '/manifest.webmanifest',
          '/icon-192.png',
          '/icon-512.png',
          '/cover.jpg',
          '/fonts/Barlow-Regular.ttf',
          '/fonts/BarlowCondensed-Bold.ttf',
          '/fonts/IBMPlexMono-Regular.ttf',
          ...Object.keys(bundle)
            .filter((x) => /\.(js|css)$/.test(x))
            .map((x) => '/' + x),
        ];
        const key =
          'inventar-shell-' + createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12);
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `
const key = ${JSON.stringify(key)}, files = ${JSON.stringify(files)};
self.addEventListener('install', event => event.waitUntil(caches.open(key).then(c => c.addAll(files)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('inventar-shell-') && k !== key).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const r = event.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (r.mode === 'navigate' && ['/', '/admin', '/admin/'].includes(u.pathname)) {
    event.respondWith(fetch(r).catch(() => caches.match('/'))); return;
  }
  if (files.includes(u.pathname)) event.respondWith(caches.match(u.pathname).then(hit => hit || fetch(r)));
});
`,
        });
      },
    },
  ],
}));
