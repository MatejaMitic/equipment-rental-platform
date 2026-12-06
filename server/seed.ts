import { Binary, type MongoClient, type Db, type Document } from 'mongodb';
import { readFile } from 'node:fs/promises';
import { hashPassword } from './accounts';

export async function seed(client: MongoClient, db: Db) {
  const collection = (name: string) => db.collection<Document & { _id: string }>(name);
  if (await collection('setup').findOne({ _id: 'inventar-v1' })) return;
  const users = await Promise.all(
    [
      ['ana', 'Ana', 'Petrović', '+381 60 1234567'],
      ['marko', 'Marko', 'Jovanović', '+381 61 2345678'],
      ['admin', 'Mila', 'Nikolić', '+381 11 1234567'],
    ].map(async ([id, firstName, lastName, phone]) => ({
      _id: id,
      username: id,
      firstName,
      lastName,
      phone,
      email: id + '@example.test',
      role: id === 'admin' ? 'admin' : 'user',
      authVersion: 1,
      passwordHash: await hashPassword(id === 'admin' ? 'Admin1234!' : 'Demo1234!'),
    })),
  );
  const items = [
    [
      'K-01',
      'Canon EOS 80D',
      'Kamera',
      'DSLR kamera sa objektivom 18–55 mm, baterijom i memorijskom karticom.',
      12000,
      'camera',
    ],
    [
      'M-02',
      'Shure SM58',
      'Mikrofon',
      'Dinamički mikrofon za govor, intervju i podkast. U kompletu su kabl i stalak.',
      8000,
      'microphone',
    ],
    [
      'L-03',
      'Lenovo ThinkPad L390',
      'Laptop',
      'Prenosni računar za rad na projektima i prezentacijama, sa punjačem.',
      18000,
      'laptop',
    ],
    [
      'P-04',
      'Epson EX3280',
      'Projektor',
      'Projektor za prezentacije sa torbom, naponskim i HDMI kablom.',
      20000,
      'projector',
    ],
  ] as const;
  const images = await Promise.all(
    items.map(async ([id, , , , , file]) => ({
      _id: 'seed-' + id,
      kind: 'catalog',
      ownerId: null,
      contentType: 'image/jpeg',
      bytes: new Binary(await readFile(new URL('../seed/' + file + '.jpg', import.meta.url))),
    })),
  );
  await client.withSession((s) =>
    s.withTransaction(async () => {
      if (await collection('setup').findOne({ _id: 'inventar-v1' }, { session: s })) return;
      await collection('setup').insertOne(
        { _id: 'inventar-v1', createdAt: new Date() },
        { session: s },
      );
      await collection('users').insertMany(users, { session: s });
      await collection('photos').insertMany(images, { session: s });
      await collection('equipment').insertMany(
        items.map(([id, name, type, description, rateCents]) => ({
          _id: id,
          name,
          type,
          description,
          rateCents,
          photoId: 'seed-' + id,
          status: id === 'L-03' ? 'maintenance' : 'ready',
          ...(id === 'L-03' ? { statusReason: 'Redovan servis baterije.' } : {}),
          version: 1,
        })),
        { session: s },
      );
    }),
  );
}
