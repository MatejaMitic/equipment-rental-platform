import express, { type ErrorRequestHandler } from 'express';
import { resolve } from 'node:path';
import type { Db, MongoClient } from 'mongodb';
import { accountRouter, failure, initAccounts } from './accounts';
import { domainRouter, initDomain } from './domain';
import { seed } from './seed';

export async function createApp(client: MongoClient, db: Db) {
  await initAccounts(db);
  await initDomain(db);
  await seed(client, db);
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    });
    next();
  });
  const allowedNativeOrigins = new Set(['https://localhost', 'capacitor://localhost']);
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    const origin = req.get('origin');
    if (origin && allowedNativeOrigins.has(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key',
      });
      res.vary('Origin');
      if (req.method === 'OPTIONS') {
        res.sendStatus(204);
        return;
      }
    }
    next();
  });
  app.get('/api/health', async (_req, res) => {
    await db.command({ ping: 1 });
    res.json({ ok: true });
  });
  app.use('/api', express.json({ limit: '6mb' }), accountRouter(db), domainRouter(client, db));
  app.use('/api', (_req, _res, next) => next(failure(404, 'Putanja nije pronađena.')));
  app.use(
    express.static(resolve('dist'), {
      index: false,
      setHeaders: (res, path) => {
        if (path.endsWith('sw.js') || path.endsWith('index.html'))
          res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.get(['/', '/admin', '/admin/'], (_req, res) => res.sendFile(resolve('dist/index.html')));
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = Number(err.status);
    if (Number.isInteger(status) && status >= 400 && status < 500) {
      const message =
        err.type === 'entity.too.large'
          ? 'Fotografija je prevelika.'
          : err.type === 'entity.parse.failed'
            ? 'Zahtev nema ispravan JSON oblik.'
            : err.message;
      res.status(status).json({ error: message });
      return;
    }
    console.error('Greška pri obradi:', err.name ?? 'Error', err.code ?? '');
    res
      .status(503)
      .json({ error: 'Evidencija trenutno nije dostupna. Proverite ishod i pokušajte ponovo.' });
  };
  app.use(errorHandler);
  return app;
}
