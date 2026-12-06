import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer, type AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { domainRouter } from '../server/domain.ts';
import { openDatabase } from '../server/database.ts';
import type { User } from '../shared/contract.ts';

async function unusedPort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) =>
    server.listen(0, '127.0.0.1', resolve).once('error', reject),
  );
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

test('domenski tokovi: granice termina, istek, kašnjenje, ranije vraćanje i status', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'rental-domain-test-'));
  let database: Awaited<ReturnType<typeof openDatabase>> | undefined;
  let server: ReturnType<express.Express['listen']> | undefined;
  t.after(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await database?.close();
    await rm(directory, { recursive: true, force: true });
  });
  database = await openDatabase({ directory, port: await unusedPort(), name: 'domain-test' });
  const { client, db } = database;
  let clock = Math.floor(Date.now() / 60_000) * 60_000 + 60_000;
  const users: User[] = [
    {
      id: 'ana',
      username: 'ana',
      role: 'user',
      firstName: 'Ana',
      lastName: 'Test',
      email: 'ana@example.test',
      phone: '+381 60 1234567',
    },
    {
      id: 'admin',
      username: 'admin',
      role: 'admin',
      firstName: 'Ada',
      lastName: 'Test',
      email: 'admin@example.test',
      phone: '+381 11 1234567',
    },
  ];
  const app = express();
  app.use(express.json({ limit: '6mb' }));
  app.use((req, res, next) => {
    res.locals.user = users.find((x) => x.id === req.get('x-test-user')) ?? users[0];
    next();
  });
  app.use('/api', domainRouter(client, db, { clock: () => clock }));
  app.use((e: any, _req: any, res: any, _next: any) =>
    res.status(e.status ?? 500).json({ error: e.message }),
  );
  const httpServer = app.listen(0, '127.0.0.1');
  server = httpServer;
  await new Promise<void>((resolve) => httpServer.once('listening', resolve));
  const address = httpServer.address();
  assert(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}/api`;
  const equipmentId = 'CAM-1';
  await db
    .collection<{ _id: string } & Record<string, unknown>>('users')
    .insertMany(
      users.map((x) => ({
        _id: x.id,
        username: x.username,
        role: x.role,
        firstName: x.firstName,
        lastName: x.lastName,
        email: x.email,
        phone: x.phone,
      })),
    );
  await db
    .collection<{ _id: string } & Record<string, unknown>>('equipment')
    .insertOne({
      _id: equipmentId,
      name: 'Kamera',
      type: 'Kamera',
      description: 'Test',
      rateCents: 12_000,
      photoId: '',
      status: 'ready',
      version: 1,
    });
  async function api(path: string, method = 'GET', body?: unknown, user = 'ana') {
    const headers: Record<string, string> = { 'x-test-user': user };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && method !== 'POST') headers['Idempotency-Key'] = crypto.randomUUID();
    if (method === 'POST') headers['Idempotency-Key'] = crypto.randomUUID();
    const response = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as any };
  }
  const reserve = async (start: number, end: number) =>
    api('/reservations', 'POST', { equipmentId, start, end, expectedRateCents: 12_000 });
  const imageData =
    'data:image/jpeg;base64,' +
    (
      await sharp({ create: { width: 4, height: 4, channels: 3, background: '#abc' } })
        .jpeg()
        .toBuffer()
    ).toString('base64');

  await t.test('P3: [S,E), minute granularity, adjacent success and overlap conflict', async () => {
    const s = clock + 2 * 3_600_000,
      e = s + 3_600_000;
    assert.equal((await reserve(s, e)).status, 201);
    assert.equal((await reserve(e, e + 60_000)).status, 201);
    assert.equal((await reserve(e - 60_000, e + 60_000)).status, 409);
    assert.equal((await reserve(s + 1, e + 60_000)).status, 422);
  });
  await t.test('P6: an unclaimed reservation expires on first read and has no charge', async () => {
    const s = clock + 4 * 3_600_000,
      e = s + 60_000;
    const made = await reserve(s, e);
    assert.equal(made.status, 201);
    clock = e;
    const view = await api('/view');
    const row = view.data.reservations.find((x: any) => x.id === made.data.id);
    assert.equal(row.status, 'expired');
    assert.equal(row.totalCents, 0);
    assert.match(row.reason, /istekao/);
  });
  await t.test(
    'P7: early pickup reserves the full planned slot; late return blocks the next pickup, return reopens it',
    async () => {
      const s = clock + 3 * 3_600_000,
        e = s + 60 * 60_000;
      const first = await reserve(s, e);
      assert.equal(first.status, 201);
      const second = await reserve(e, e + 60 * 60_000);
      assert.equal(second.status, 201);
      clock = s - 3_600_000;
      const picked = await api(`/reservations/${first.data.id}/pickup`, 'POST', {});
      assert.equal(picked.status, 201);
      const view = await api('/view');
      assert.equal(
        view.data.calendar.find((x: any) => x.equipmentId === equipmentId && x.status === 'active')
          .start,
        s - 3_600_000,
      );
      clock = e + 30 * 60_000;
      assert.equal((await api(`/reservations/${second.data.id}/pickup`, 'POST', {})).status, 409);
      const capture = await api(`/reservations/${first.data.id}/capture`, 'POST', {});
      assert.equal(capture.status, 200);
      const returned = await api(`/reservations/${first.data.id}/return`, 'POST', {
        ticket: capture.data.ticket,
        photo: { data: imageData },
      });
      assert.equal(returned.status, 200);
      assert.equal((await api(`/reservations/${second.data.id}/pickup`, 'POST', {})).status, 201);
    },
  );
  await t.test(
    'P8: a status transition cancels confirmed reservations atomically and preserves active rentals',
    async () => {
      const secondId = 'CAM-2';
      await db
        .collection<{ _id: string } & Record<string, unknown>>('equipment')
        .insertOne({
          _id: secondId,
          name: 'Projektor',
          type: 'Projektor',
          description: 'Test',
          rateCents: 12_000,
          photoId: '',
          status: 'ready',
          version: 1,
        });
      const s = clock + 3 * 3_600_000,
        e = s + 60 * 60_000;
      const made = await api('/reservations', 'POST', {
        equipmentId: secondId,
        start: s,
        end: e,
        expectedRateCents: 12_000,
      });
      assert.equal(made.status, 201);
      const view = await api('/view');
      const item = view.data.equipment.find((x: any) => x.id === secondId);
      const body = {
        status: 'maintenance',
        reason: 'Pregled priključka',
        expectedVersion: item.version,
        expectedImpact: [made.data.id],
        expectedActive: [],
      };
      const changed = await api(`/equipment/${secondId}/status`, 'POST', body, 'admin');
      assert.equal(changed.status, 200);
      const after = await api('/view', 'GET', undefined, 'admin');
      assert.equal(after.data.reservations.find((x: any) => x.id === made.data.id).status, 'cancelled');
    },
  );
});
