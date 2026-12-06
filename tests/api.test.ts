import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { View } from '../shared/contract';
import { fixture } from './fixture';

test('Integracija HTTP klijenata i trajnog MongoDB replica seta', { timeout: 180000 }, async (t) => {
  const f = await fixture();
  t.after(async () => {
    await f.stop();
    await rm(f.directory, { recursive: true, force: true });
  });
  async function call(
    method: string,
    path: string,
    token = '',
    body?: object,
    key: string = randomUUID(),
  ) {
    const r = await fetch(f.url + '/api' + path, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
        'Idempotency-Key': key,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await r.json().catch(() => ({}));
    return { status: r.status, json };
  }
  async function ok(method: string, path: string, token = '', body?: object, key?: string) {
    const r = await call(method, path, token, body, key);
    assert.ok(r.status >= 200 && r.status < 300, method + ' ' + path + ' ' + JSON.stringify(r));
    return r.json;
  }
  async function denied(method: string, path: string, token = '', body?: object) {
    const r = await call(method, path, token, body);
    assert.ok(r.status >= 400 && r.status < 500, method + ' ' + path + ' ' + JSON.stringify(r));
  }
  async function login(
    username: string,
    password = username === 'admin' ? 'Admin1234!' : 'Demo1234!',
    app = username === 'admin' ? 'admin' : 'user',
  ) {
    return (await ok('POST', '/login', '', { username, password, app })).token as string;
  }
  const [ana, marko, admin] = await Promise.all(['ana', 'marko', 'admin'].map((a) => login(a)));
  const view = async (token: string): Promise<View> => await ok('GET', '/view', token);
  const photo = {
    data: 'data:image/jpeg;base64,' + (await readFile('seed/camera.jpg')).toString('base64'),
  };
  const start = Math.ceil(Date.now() / 60000) * 60000 + 300000,
    end = start + 3600000;
  const reserve = { equipmentId: 'K-01', start, end, expectedRateCents: 12000 };
  let winner = '',
    loser = '',
    rid = '',
    photoId = '',
    problemId = '',
    nextId = '';

  await t.test('F01–F04 sesije, validacija obe uloge i zaštita identiteta', async () => {
    await denied('GET', '/view');
    await denied('POST', '/login', '', { username: 'ana', password: 'Demo1234!', app: 'admin' });
    await denied('POST', '/login', '', { username: 'ana', password: 'pogrešna', app: 'user' });
    for (const tk of [ana, admin]) {
      const u = (await view(tk)).me;
      const fields = { firstName: u.firstName, lastName: 'Provera', email: u.email, phone: u.phone };
      await denied('PUT', '/profile', tk, { ...fields, phone: '+1' });
      await denied('PUT', '/profile', tk, { ...fields, role: 'admin' });
      await ok('PUT', '/profile', tk, fields);
      assert.equal((await view(tk)).me.lastName, 'Provera');
    }
    const old = await login('marko');
    await denied('POST', '/password', old, {
      currentPassword: 'Demo1234!',
      newPassword: 'Premala',
      confirmation: 'Premala',
    });
    await ok('POST', '/password', old, {
      currentPassword: 'Demo1234!',
      newPassword: 'Provera123!',
      confirmation: 'Provera123!',
    });
    await denied('GET', '/view', old);
    await denied('POST', '/login', '', { username: 'marko', password: 'Demo1234!', app: 'user' });
    await ok('POST', '/password', await login('marko', 'Provera123!'), {
      currentPassword: 'Provera123!',
      newPassword: 'Demo1234!',
      confirmation: 'Demo1234!',
    });
    await denied('GET', '/view', marko);
    const out = await login('ana');
    await ok('POST', '/logout', out, {});
    await denied('GET', '/view', out);
  });
  const second = await login('marko');
  await t.test(
    'F05–F08 paralelne rezervacije, poluotvorene granice, idempotentnost, vlasništvo',
    async () => {
      assert.equal((await view(ana)).equipment.length, 4);
      await denied('POST', '/reservations', ana, { ...reserve, start: end });
    await denied('POST', '/reservations', ana, { ...reserve, end: 9_000_000_000_000_000 });
      await denied('POST', '/reservations', ana, { ...reserve, start: start - 3600000 });
      await denied('POST', '/reservations', ana, { ...reserve, userId: 'marko' });
      const keys = [randomUUID(), randomUUID()];
      const tokens = [ana, second],
        results = await Promise.all(
          tokens.map((tk, i) => call('POST', '/reservations', tk, reserve, keys[i])),
        );
      assert.deepEqual(results.map((r) => r.status >= 200 && r.status < 300).sort(), [false, true]);
      const i = results.findIndex((r) => r.status < 300);
      winner = tokens[i];
      loser = tokens[1 - i];
      rid = results[i].json.id;
      assert.equal(results[1 - i].status, 409);
      assert.equal((await ok('POST', '/reservations', winner, reserve, keys[i])).id, rid);
      assert.equal(
        (await call('POST', '/reservations', winner, { ...reserve, end: end + 60000 }, keys[i])).status,
        409,
      );
      nextId = (
        await ok('POST', '/reservations', loser, { ...reserve, start: end, end: end + 3600000 })
      ).id;
      const lv = await view(loser);
      assert.ok(!lv.reservations.some((r) => r.id === rid));
      assert.ok(lv.calendar.every((c) => !('userId' in c) && !('username' in c)));
      await denied('POST', '/reservations/' + rid + '/pickup', loser, {});
      await denied('POST', '/reservations/' + rid + '/pickup', admin, {});
      const key = randomUUID();
      const pickups = await Promise.all(
        [0, 1].map(() => ok('POST', '/reservations/' + rid + '/pickup', winner, {}, key)),
      );
      assert.equal(pickups[0].id, pickups[1].id);
      assert.equal((await view(winner)).notifications.length, 1);
    },
  );
  await t.test('F13–F19 oprema, cene, prijava sa fotografijom, posledice odluke', async () => {
    const item = {
      id: 'TEST-01',
      name: 'Test kamera',
      type: 'Kamera',
      description: 'Provera izmene.',
      rateCents: 1800,
      status: 'ready',
      photo,
    };
    await denied('POST', '/equipment', ana, item);
    await ok('POST', '/equipment', admin, item);
    await denied('POST', '/equipment', admin, item);
    const edit = {
      name: 'Izmenjen naziv',
      type: item.type,
      description: item.description,
      rateCents: 2400,
      expectedVersion: 1,
    };
    await ok('PUT', '/equipment/TEST-01', admin, edit);
    await denied('PUT', '/equipment/TEST-01', admin, edit);
    await denied('POST', '/reservations', winner, {
      ...reserve,
      equipmentId: 'TEST-01',
      expectedRateCents: 1800,
    });
    const report = { equipmentId: 'K-01', reservationId: rid, description: 'Oštećen poklopac.', photo };
    await denied('POST', '/problems', loser, report);
    await denied('POST', '/problems', winner, { ...report, description: '   ' });
    const key = randomUUID();
    problemId = (await ok('POST', '/problems', winner, report, key)).id;
    assert.equal((await ok('POST', '/problems', winner, report, key)).id, problemId);
    await ok('POST', '/problems', loser, {
      equipmentId: 'TEST-01',
      description: 'Pre preuzimanja.',
      photo,
    });
    const v = await view(admin),
      problem = v.problems.find((p) => p.id === problemId)!;
    const decision = {
      status: 'maintenance',
      reason: 'Provera poklopca.',
      expectedVersion: 1,
      expectedActive: [rid],
      expectedImpact: [],
      expectedProblemVersion: problem.version,
    };
    await denied('POST', '/problems/' + problemId + '/decision', admin, decision);
    const path = '/photos/' + problem.photoIds[0];
    await denied('GET', path);
    await denied('GET', path, loser);
    await ok('POST', '/problems/' + problemId + '/decision', admin, {
      ...decision,
      expectedImpact: [nextId],
    });
    const v2 = await view(admin);
    assert.equal(v2.equipment.find((e) => e.id === 'K-01')?.status, 'maintenance');
    assert.equal(v2.reservations.find((r) => r.id === nextId)?.status, 'cancelled');
    assert.equal(v2.reservations.find((r) => r.id === rid)?.status, 'active');
    assert.equal(
      (await view(loser)).problems.some((p) => p.id === problemId),
      false,
    );
  });
  await t.test(
    'F09–F12 i F17 neuspešan upis, ponavljanje vraćanja, fotografija i restar­t',
    async () => {
      const endpoint = '/reservations/' + rid;
      const bad = { data: 'data:image/jpeg;base64,YQ==' };
      const { ticket } = await ok('POST', endpoint + '/capture', winner, {});
      await denied('POST', endpoint + '/return', winner, { photo: bad, ticket });
      await denied('POST', endpoint + '/return', winner, { photo, ticket: 'pogrešan' });
      const x = (await view(winner)).reservations.find((r) => r.id === rid)!;
      assert.equal(x.status, 'active');
      const before = await f.db.collection('photos').countDocuments();
      await f.db.command({ collMod: 'notifications', validator: { type: { $ne: 'end' } } });
      const r = await call('POST', endpoint + '/return', winner, { photo, ticket });
      assert.ok(r.status >= 400);
      assert.equal((await view(winner)).reservations.find((r) => r.id === rid)?.status, 'active');
      assert.equal(await f.db.collection('photos').countDocuments(), before);
      await f.db.command({ collMod: 'notifications', validator: {} });
      const key = randomUUID();
      await ok('POST', endpoint + '/return', winner, { photo, ticket }, key);
      await ok('POST', endpoint + '/return', winner, { photo, ticket }, key);
      const v = await view(winner),
        done = v.reservations.find((r) => r.id === rid)!;
      assert.equal(done.status, 'completed');
      assert.equal(done.photoIds.length, 1);
      photoId = done.photoIds[0];
      assert.equal(
        done.totalCents,
        Number(
          (12000n * BigInt(Math.floor((done.actualEnd! - done.actualStart!) / 1000)) + 1800n) / 3600n,
        ),
      );
      assert.equal(v.notifications.filter((n) => n.reservationId === rid).length, 2);
      await f.restart();
      const av = await view(admin);
      assert.deepEqual(
        av.reservations.find((r) => r.id === rid),
        done,
      );
      assert.equal(av.problems.find((p) => p.id === problemId)?.decision?.reason, 'Provera poklopca.');
      for (const tk of [winner, admin]) {
        const img = await fetch(f.url + '/api/photos/' + photoId, {
          headers: { authorization: 'Bearer ' + tk },
        });
        assert.equal(img.status, 200);
        assert.ok((await img.arrayBuffer()).byteLength > 100);
      }
      await denied('GET', '/photos/' + photoId, loser);
      await denied('GET', '/photos/' + photoId);
    },
  );
});
