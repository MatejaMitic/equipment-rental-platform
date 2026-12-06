import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import type { Document } from 'mongodb';
import sharp from 'sharp';
import { fixture } from './fixture';
import type { View } from '../shared/contract';

test('Nezavisna provera fizičke zauzetosti, dokaza i transakcija', {timeout: 120_000}, async t => {
  const f = await fixture();
  t.after(async () => {
    await f.stop();
    await rm(f.directory, {recursive: true, force: true});
  });
  const collection = (name: string) => f.db.collection<Document & {_id: string}>(name);
  const photoBytes = await readFile('seed/camera.jpg');
  const photo = {data: 'data:image/jpeg;base64,' + photoBytes.toString('base64')};
  async function call(method: string, path: string, token: string, body?: object, key = randomUUID()) {
    const response = await fetch(f.url + '/api' + path, {
      method,
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Idempotency-Key': key},
      body: body && JSON.stringify(body),
    });
    return {status: response.status, data: await response.json()};
  }
  async function must(method: string, path: string, token: string, body?: object) {
    const response = await call(method, path, token, body);
    assert.ok(response.status < 300, path + ': ' + JSON.stringify(response));
    return response.data;
  }
  async function login(username: string) {
    const admin = username === 'admin';
    return (await must('POST', '/login', '', {username, app: admin ? 'admin' : 'user', password: admin ? 'Admin1234!' : 'Demo1234!'})).token as string;
  }
  const [ana, marko, admin] = await Promise.all(['ana', 'marko', 'admin'].map(login));
  const start = Math.ceil(Date.now() / 60_000) * 60_000 + 300_000;
  const reservation = (equipmentId: string, offset = 0) => ({equipmentId, expectedRateCents: 1800, start: start + offset, end: start + offset + 60_000});
  const newItem = (id: string) => ({id, name: id, type: 'Kamera', description: 'Izdvojena provera', rateCents: 1800, status: 'ready', photo});
  const add = (id: string) => must('POST', '/equipment', admin, newItem(id));
  const view = async (token: string): Promise<View> => must('GET', '/view', token);

  await t.test('P6: prethodni je vratio posle isteka sledećeg termina, pa se server i mongod ponovo pokreću', async () => {
    await add('ISTEK');
    const first = await must('POST', '/reservations', ana, reservation('ISTEK'));
    const next = await must('POST', '/reservations', marko, reservation('ISTEK', 60_000));
    await must('POST', '/reservations/' + first.id + '/pickup', ana, {});
    const {ticket} = await must('POST', '/reservations/' + first.id + '/capture', ana, {});
    // Pomeri samo istoriju ove privremene baze kako bi oba termina prošla bez čekanja i bez GET /view.
    const past = Math.floor(Date.now() / 60_000) * 60_000 - 300_000;
    await collection('reservations').updateOne({_id: first.id}, {$set: {start: past, end: past + 60_000, actualStart: past}});
    await collection('rentals').updateOne({reservationId: first.id}, {$set: {start: past, end: past + 60_000, startedAt: past}});
    await collection('reservations').updateOne({_id: next.id}, {$set: {start: past + 60_000, end: past + 120_000}});
    await must('POST', '/reservations/' + first.id + '/return', ana, {ticket, photo});
    await f.restart();
    const nextRecord = (await view(marko)).reservations.find(row => row.id === next.id)!;
    assert.equal(nextRecord.status, 'unavailable');
    assert.equal(nextRecord.totalCents, 0);
    assert.equal(await collection('rentals').countDocuments({reservationId: next.id}), 0);
  });

  await t.test('P6: povratak tačno na E sledeće rezervacije oslobađa opremu u tom trenutku', async () => {
    await add('TACNO-E');
    const previous = await must('POST', '/reservations', ana, reservation('TACNO-E'));
    const next = await must('POST', '/reservations', marko, reservation('TACNO-E', 60_000));
    await must('POST', '/reservations/' + previous.id + '/pickup', ana, {});
    const capture = await must('POST', '/reservations/' + previous.id + '/capture', ana, {});
    await must('POST', '/reservations/' + previous.id + '/return', ana, {ticket: capture.ticket, photo});
    const e = Math.floor(Date.now() / 60_000) * 60_000 - 60_000;
    await collection('reservations').updateOne({_id: previous.id}, {$set: {start: e-120_000, end: e-60_000, actualStart: e-120_000, actualEnd: e}});
    await collection('rentals').updateOne({reservationId: previous.id}, {$set: {start: e-120_000, end: e-60_000, startedAt: e-120_000, endedAt: e}});
    await collection('reservations').updateOne({_id: next.id}, {$set: {start: e-60_000, end: e}});
    assert.equal((await view(marko)).reservations.find(r => r.id === next.id)?.status, 'expired');
  });

  await t.test('P5: potvrđeni nepreuzeti raniji termin sprečava preuzimanje u dodatnom satu', async () => {
    await add('DODATNI-SAT');
    const earlier = await must('POST', '/reservations', ana, reservation('DODATNI-SAT'));
    const later = await must('POST', '/reservations', marko, reservation('DODATNI-SAT', 60_000));
    assert.equal((await call('POST', '/reservations/' + later.id + '/pickup', marko, {})).status, 409);
    assert.equal((await view(ana)).reservations.find(r => r.id === earlier.id)?.status, 'confirmed');
    assert.equal(await collection('rentals').countDocuments({reservationId: later.id}), 0);
  });

  await t.test('P4: korekcija serverskog sata unazad ne može da upiše završetak pre početka', async () => {
    await add('SAT');
    const r = await must('POST', '/reservations', ana, reservation('SAT'));
    await must('POST', '/reservations/' + r.id + '/pickup', ana, {});
    const {ticket} = await must('POST', '/reservations/' + r.id + '/capture', ana, {});
    const actualStart = Math.floor(Date.now() / 1000) * 1000 + 20_000;
    await collection('reservations').updateOne({_id: r.id}, {$set: {actualStart}});
    await collection('rentals').updateOne({reservationId: r.id}, {$set: {startedAt: actualStart}});
    const result = await call('POST', '/reservations/' + r.id + '/return', ana, {ticket, photo});
    const record = (await view(ana)).reservations.find(x => x.id === r.id)!;
    if (result.status >= 400) {
      assert.equal(record.status, 'active');
      assert.equal(record.actualEnd, null);
      assert.equal(await collection('notifications').countDocuments({reservationId: r.id, type: 'end'}), 0);
    } else {
      assert.ok(record.actualEnd !== null && record.actualEnd >= actualStart, 'Vreme završetka prethodi početku');
    }
  });

  await t.test('F19: sačuvani JPEG sa čitljivim zaglavljem i oštećenim pikselima sprečava odluku', async () => {
    const id = 'DOKAZ';
    await add(id);
    const report = await must('POST', '/problems', ana, {equipmentId: id, description: 'Provera oštećenog dokaza', photo});
    const problem = (await view(admin)).problems.find(p => p.id === report.id)!;
    const partial = photoBytes.subarray(0, Math.floor(photoBytes.length / 2));
    assert.equal((await sharp(partial).metadata()).format, 'jpeg');
    await assert.rejects(() => sharp(partial, {failOn: 'error'}).raw().toBuffer());
    await collection('photos').updateOne({_id: problem.photoIds[0]}, {$set: {bytes: partial}});
    const result = await call('POST', '/problems/' + report.id + '/decision', admin, {
      status: 'maintenance', reason: 'Pregled dokaza', expectedVersion: 1, expectedImpact: [], expectedActive: [], expectedProblemVersion: 1,
    });
    assert.equal(result.status, 409);
    const after = await view(admin);
    assert.equal(after.problems.find(p => p.id === report.id)?.status, 'new');
    assert.equal(after.equipment.find(e => e.id === id)?.status, 'ready');
  });

  await t.test('F19: neuspešan poslednji upis odluke vraća opremu i rezervaciju, isti zahtev uspeva posle oporavka', async () => {
    const id = 'PREKID';
    await add(id);
    const reservationId = (await must('POST', '/reservations', marko, reservation(id))).id;
    const problemId = (await must('POST', '/problems', ana, {equipmentId: id, description: 'Pregled konektora', photo})).id;
    const decision = {status: 'disabled', reason: 'Pregled konektora', expectedVersion: 1, expectedImpact: [reservationId], expectedActive: [], expectedProblemVersion: 1};
    const path = '/problems/' + problemId + '/decision', key = randomUUID();
    await f.db.command({collMod: 'problems', validator: {status: {$ne: 'resolved'}}});
    try {
      assert.equal((await call('POST', path, admin, decision, key)).status, 503);
      const state = await view(admin);
      assert.equal(state.problems.find(p => p.id === problemId)?.status, 'new');
      assert.equal(state.equipment.find(e => e.id === id)?.status, 'ready');
      assert.equal(state.reservations.find(r => r.id === reservationId)?.status, 'confirmed');
    } finally {
      await f.db.command({collMod: 'problems', validator: {}});
    }
    assert.equal((await call('POST', path, admin, decision, key)).status, 200);
    assert.equal((await call('POST', path, admin, decision, key)).status, 200);
    assert.equal((await call('POST', path, admin, {...decision, reason: 'Novo obrazloženje'}, key)).status, 409);
    const recovered = await view(admin);
    assert.equal(recovered.problems.find(p => p.id === problemId)?.version, 2);
    assert.equal(recovered.equipment.find(e => e.id === id)?.status, 'disabled');
    assert.equal(recovered.reservations.find(r => r.id === reservationId)?.status, 'cancelled');
  });

  await t.test('F15: paralelni administratori, sačuvana satnica i osvežena cena', async () => {
    const id = 'SATNICA';
    await add(id);
    const r = await must('POST', '/reservations', ana, reservation(id));
    const anotherAdminSession = await login('admin');
    const edits = await Promise.all([admin, anotherAdminSession].map((token, index) => call('PUT', '/equipment/' + id, token, {
      name: 'Nova kamera', type: 'Kamera', description: 'Izmenjen opis', expectedVersion: 1, rateCents: 2000 + index * 100,
    })));
    assert.deepEqual(edits.map(x => x.status).sort(), [200, 409]);
    const state = await view(ana);
    const price = state.equipment.find(e => e.id === id)!.rateCents;
    assert.equal(state.reservations.find(x => x.id === r.id)?.rateCents, 1800);
    assert.equal((await call('POST', '/reservations', ana, reservation(id, 60_000))).status, 409);
    const later = await must('POST', '/reservations', marko, {...reservation(id, 60_000), expectedRateCents: price});
    assert.equal((await view(marko)).reservations.find(x => x.id === later.id)?.rateCents, price);
  });
});
