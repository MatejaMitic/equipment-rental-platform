import express, { type Request, type Response, type NextFunction, type Router } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Db, MongoClient, ClientSession, Collection } from 'mongodb';
import sharp from 'sharp';
import type {
  User,
  Equipment,
  Reservation,
  Busy,
  Problem,
  Notice,
  View,
  EquipmentStatus,
} from '../shared/contract.ts';

type D = Record<string, any> & { _id: string };
type Req = Request & { body: any };
const names = {
  users: 'users',
  equipment: 'equipment',
  reservations: 'reservations',
  rentals: 'rentals',
  photos: 'photos',
  problems: 'problems',
  notifications: 'notifications',
  operations: 'operations',
  tickets: 'captureTickets',
} as const;
const c = <T extends D = D>(db: Db, name: string): Collection<T> => db.collection<T>(name);
const statuses: EquipmentStatus[] = ['ready', 'maintenance', 'disabled'];
const busyStatuses = ['confirmed', 'active'];
const nowMs = () => Math.floor(Date.now() / 1000) * 1000;
const newId = () => randomUUID();
const err = (status: number, message: string): never => {
  const e: any = new Error(message);
  e.status = status;
  throw e;
};
function ensure(value: unknown, status: number, message: string): asserts value {
  if (!value) err(status, message);
}
function objectFields(value: any, required: string[], optional: string[] = []) {
  ensure(
    value && typeof value === 'object' && !Array.isArray(value),
    400,
    'Zahtev mora biti JSON objekat.',
  );
  const allowed = new Set([...required, ...optional]);
  ensure(
    Object.keys(value).every((k) => allowed.has(k)),
    400,
    'Zahtev sadrži nedozvoljeno polje.',
  );
  ensure(
    required.every((k) => Object.hasOwn(value, k)),
    400,
    'Zahtevu nedostaju obavezna polja.',
  );
}
function pathId(value: unknown): string {
  ensure(
    typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 128 &&
      value !== '.' &&
      value !== '..' &&
      !/[\/\\]/.test(value),
    400,
    'Identifikator nije ispravan.',
  );
  return value;
}
const overlaps = (a: number, b: number, c0: number, d: number) => a < d && c0 < b;
const wholeSeconds = (a: number, b: number) => Math.max(0, Math.floor((b - a) / 1000));
export function amountForSeconds(rateCents: number, seconds: number): number {
  ensure(
    Number.isSafeInteger(rateCents) && rateCents > 0 && Number.isSafeInteger(seconds) && seconds >= 0,
    422,
    'Neispravni podaci za obračun.',
  );
  const n = (BigInt(rateCents) * BigInt(seconds) + 1800n) / 3600n;
  ensure(n <= BigInt(Number.MAX_SAFE_INTEGER), 422, 'Iznos je van dozvoljenog opsega.');
  return Number(n);
}
const role = (u: User, r: 'user' | 'admin') =>
  ensure(u.role === r, 403, 'Nemate ovlašćenje za ovu akciju.');
function me(res: Response): User {
  const u = res.locals.user as User | undefined;
  ensure(
    u && typeof u.id === 'string' && (u.role === 'admin' || u.role === 'user'),
    401,
    'Prijava je istekla. Prijavite se ponovo.',
  );
  return u;
}
function cleanUser(d: any): User {
  return {
    id: String(d._id),
    username: d.username,
    role: d.role,
    firstName: d.firstName,
    lastName: d.lastName,
    email: d.email,
    phone: d.phone,
  };
}
function cleanEquipment(d: any): Equipment {
  return {
    id: String(d._id),
    name: d.name,
    type: d.type,
    description: d.description,
    rateCents: d.rateCents,
    photoId: d.photoId,
    status: d.status,
    version: d.version,
    ...(d.statusReason ? { statusReason: d.statusReason } : {}),
    ...(d.statusAt ? { statusAt: d.statusAt } : {}),
    ...(d.statusBy ? { statusBy: d.statusBy } : {}),
  };
}
function cleanReservation(d: any): Reservation {
  return {
    id: String(d._id),
    userId: d.userId,
    equipmentId: d.equipmentId,
    start: d.start,
    end: d.end,
    rateCents: d.rateCents,
    status: d.status,
    actualStart: d.actualStart ?? null,
    actualEnd: d.actualEnd ?? null,
    totalCents: d.totalCents ?? 0,
    photoIds: d.photoIds ?? [],
    reason: d.reason ?? '',
  };
}
function failRoute(fn: (req: Req, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req as Req, res, next).catch(next);
  };
}
function ok(res: Response, data: unknown, status = 200) {
  return res.status(status).json(data);
}
function canonical(v: any): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(v[k]))
      .join(',')}}`;
  return JSON.stringify(v);
}
function signature(req: Request) {
  return createHash('sha256')
    .update(`${req.method}\n${req.path}\n${canonical((req as Req).body ?? {})}`)
    .digest('hex');
}
async function atomic<T>(
  client: MongoClient,
  db: Db,
  req: Request,
  user: User,
  work: (s: ClientSession) => Promise<T>,
): Promise<T> {
  const key = req.get('Idempotency-Key');
  ensure(
    typeof key === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key),
    400,
    'Nedostaje ispravan Idempotency-Key.',
  );
  const sig = signature(req),
    s = client.startSession();
  try {
    return (await s.withTransaction(
      async () => {
        const old = await c(db, names.operations).findOne({ userId: user.id, key }, { session: s });
        if (old) {
          ensure(old.signature === sig, 409, 'Idempotency-Key je već iskorišćen za drugačiji zahtev.');
          return old.result as T;
        }
        const result = await work(s);
        await c(db, names.operations).insertOne(
          { _id: newId(), userId: user.id, key, signature: sig, result, createdAt: nowMs() },
          { session: s },
        );
        return result;
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      },
    )) as T;
  } catch (e: any) {
    if (e?.code === 11000) {
      const old = await c(db, names.operations).findOne({ userId: user.id, key });
      if (old) {
        ensure(old.signature === sig, 409, 'Idempotency-Key je već iskorišćen za drugačiji zahtev.');
        return old.result as T;
      }
      if (req.method === 'POST' && req.path === '/equipment') err(409, 'Oznaka primerka već postoji.');
    }
    throw e;
  } finally {
    await s.endSession();
  }
}
async function touchEquipment(db: Db, s: ClientSession, id: string) {
  const r = await c(db, names.equipment).updateOne(
    { _id: id },
    { $inc: { domainRevision: 1 } },
    { session: s },
  );
  ensure(r.matchedCount === 1, 404, 'Oprema nije pronađena.');
}
async function expireReservations(db: Db, s: ClientSession, at: number) {
  const rs = await c(db, names.reservations)
    .find({ status: 'confirmed', end: { $lte: at } }, { session: s })
    .toArray();
  for (const r of rs) {
    const block = await c(db, names.reservations).findOne(
      {
        _id: { $ne: r._id },
        equipmentId: r.equipmentId,
        end: { $lt: r.end },
        actualStart: { $lt: r.end },
        $or: [{ status: 'active' }, { status: 'completed', actualEnd: { $gt: r.end } }],
      },
      { session: s },
    );
    await c(db, names.reservations).updateOne(
      { _id: r._id, status: 'confirmed' },
      {
        $set: {
          status: block ? 'unavailable' : 'expired',
          reason: block
            ? 'Neostvarena zbog nedostupnosti: prethodni korisnik nije vratio opremu do isteka termina.'
            : 'Termin je istekao bez preuzimanja. Nema naknade.',
          totalCents: 0,
        },
      },
      { session: s },
    );
  }
}
type ValidPhoto = { contentType: string; bytes: Buffer; width: number; height: number };
async function validatePhoto(upload: any): Promise<ValidPhoto> {
  ensure(upload && typeof upload.data === 'string', 422, 'Dodajte fotografiju kao data URL.');
  const m = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(upload.data);
  ensure(m, 422, 'Fotografija mora biti JPEG ili PNG.');
  const bytes = Buffer.from(m![2]!, 'base64');
  ensure(
    bytes.length > 0 && bytes.length <= 4 * 1024 * 1024,
    422,
    'Fotografija mora biti manja od 4 MiB.',
  );
  try {
    const im = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' }),
      meta = await im.metadata();
    ensure(
      (meta.format === 'jpeg' && m![1] === 'image/jpeg') ||
        (meta.format === 'png' && m![1] === 'image/png'),
      422,
      'Sadržaj fotografije ne odgovara tipu JPEG/PNG.',
    );
    ensure(
      !!meta.width && !!meta.height && meta.width! * meta.height! <= 40_000_000,
      422,
      'Dimenzije fotografije su prevelike.',
    );
    await im.rotate().toBuffer();
    return { contentType: m![1]!, bytes, width: meta.width!, height: meta.height! };
  } catch (e: any) {
    if (e?.status) throw e;
    return err(422, 'Fotografija je oštećena ili ne može da se dekodira.');
  }
}
async function storePhoto(
  db: Db,
  s: ClientSession,
  upload: any,
  kind: 'catalog' | 'return' | 'problem',
  ownerId: string | null,
) {
  const v = await validatePhoto(upload),
    id = newId();
  await c(db, names.photos).insertOne(
    {
      _id: id,
      kind,
      ownerId,
      contentType: v.contentType,
      bytes: v.bytes,
      width: v.width,
      height: v.height,
      at: nowMs(),
    },
    { session: s },
  );
  return id;
}
async function getEquipment(db: Db, id: string, s?: ClientSession) {
  const e = await c(db, names.equipment).findOne({ _id: id }, { session: s });
  ensure(e, 404, 'Oprema nije pronađena.');
  return e;
}
async function getUser(db: Db, id: string, s?: ClientSession) {
  const u = await c(db, names.users).findOne({ _id: id }, { session: s });
  ensure(u, 404, 'Korisnik nije pronađen.');
  return u;
}
const startOf = (r: any) => (r.status === 'active' ? Math.min(r.start, r.actualStart) : r.start);
async function rentalForReservation(db: Db, reservation: any, s?: ClientSession) {
  return c(db, names.rentals).findOne({ reservationId: reservation._id }, { session: s });
}
async function resultSets(db: Db, id: string, newStatus: string, s: ClientSession) {
  ensure(statuses.includes(newStatus as EquipmentStatus), 422, 'Izaberite važeći status opreme.');
  const e = await getEquipment(db, id, s);
  const affected =
    newStatus === 'ready'
      ? []
      : await c(db, names.reservations)
          .find({ equipmentId: id, status: 'confirmed' }, { session: s })
          .toArray();
  const active = await c(db, names.reservations)
    .find({ equipmentId: id, status: 'active' }, { session: s })
    .toArray();
  return { e, affected, active };
}
function expectedSets(b: any, x: { e: any; affected: any[]; active: any[] }) {
  ensure(
    b.expectedVersion === x.e.version,
    409,
    'Oprema je izmenjena. Osvežite podatke i ponovo potvrdite.',
  );
  const impact = x.affected.map((r) => r._id).sort(),
    active = x.active.map((r) => r._id).sort();
  ensure(
    canonical(b.expectedImpact) === canonical(impact),
    409,
    'Pogođene rezervacije su promenjene. Pregledajte posledice i ponovo potvrdite.',
  );
  ensure(
    canonical(b.expectedActive) === canonical(active),
    409,
    'Aktivna iznajmljivanja su promenjena. Pregledajte posledice i ponovo potvrdite.',
  );
}

export async function initDomain(db: Db) {
  await Promise.all([
    c(db, names.equipment).createIndex({ code: 1 }, { unique: true, sparse: true }),
    c(db, names.reservations).createIndex({ equipmentId: 1, status: 1, start: 1, end: 1 }),
    c(db, names.reservations).createIndex({ userId: 1, start: -1 }),
    c(db, names.rentals).createIndex({ reservationId: 1 }, { unique: true }),
    c(db, names.rentals).createIndex({ userId: 1, startedAt: -1 }),
    c(db, names.photos).createIndex({ ownerId: 1, kind: 1 }),
    c(db, names.problems).createIndex({ userId: 1, at: -1 }),
    c(db, names.notifications).createIndex({ reservationId: 1, type: 1 }, { unique: true }),
    c(db, names.notifications).createIndex({ userId: 1, at: -1 }),
    c(db, names.operations).createIndex({ userId: 1, key: 1 }, { unique: true }),
    c(db, names.tickets).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export function domainRouter(
  client: MongoClient,
  db: Db,
  options: { clock?: () => number } = {},
): Router {
  const now = options.clock ?? Date.now;
  const r = express.Router();
  r.get(
    '/view',
    failRoute(async (_q, res) => {
      const u = me(res),
        at = now();
      let data!: View;
      const s = client.startSession();
      try {
        await s.withTransaction(async () => {
          await expireReservations(db, s, at);
          const self = await getUser(db, u.id, s);
          const equipment = await c(db, names.equipment).find({}, { session: s }).toArray();
          const reservations = await c(db, names.reservations)
            .find(u.role === 'admin' ? {} : { userId: u.id }, { session: s })
            .toArray();
          const allUsers =
            u.role === 'admin'
              ? await c(db, names.users)
                  .find(
                    {},
                    {
                      session: s,
                      projection: {
                        username: 1,
                        role: 1,
                        firstName: 1,
                        lastName: 1,
                        email: 1,
                        phone: 1,
                      },
                    },
                  )
                  .toArray()
              : [];
          const issues = await c(db, names.problems)
            .find(u.role === 'admin' ? {} : { userId: u.id }, { session: s })
            .toArray();
          const notices =
            u.role === 'user'
              ? await c(db, names.notifications).find({ userId: u.id }, { session: s }).toArray()
              : [];
          const occupied = await c(db, names.reservations)
            .find({ status: { $in: busyStatuses } }, { session: s })
            .toArray();
          const calendar: Busy[] = occupied.map((x) => ({
            equipmentId: x.equipmentId,
            start: startOf(x),
            end: x.end,
            status: x.status,
            overdue: x.status === 'active' && at >= x.end,
          }));
          const myNotices: Notice[] = notices.map((x) => ({
            id: x._id,
            reservationId: x.reservationId,
            at: x.at,
            type: x.type,
            text: x.text,
          }));
          data = {
            serverNow: at,
            me: cleanUser(self),
            users: allUsers.map(cleanUser),
            equipment: equipment.map(cleanEquipment),
            reservations: reservations.map(cleanReservation),
            calendar,
            problems: issues.map((x) => withoutId(x) as Problem),
            notifications: myNotices,
          };
        });
      } finally {
        await s.endSession();
      }
      return ok(res, data);
    }),
  );
  r.get(
    '/photos/:id',
    failRoute(async (req, res) => {
      const u = me(res),
        id = pathId(req.params.id),
        p = await c(db, names.photos).findOne({ _id: id });
      ensure(p, 404, 'Fotografija nije pronađena.');
      let allowed = p.kind === 'catalog' || u.role === 'admin' || p.ownerId === u.id;
      if (!allowed && p.kind === 'return')
        allowed = !!(await c(db, names.reservations).findOne({ userId: u.id, photoIds: p._id }));
      ensure(allowed, 403, 'Nemate pristup ovoj fotografiji.');
      const bytes = Buffer.isBuffer(p.bytes) ? p.bytes : Buffer.from(p.bytes?.buffer ?? p.bytes);
      res.set({
        'Content-Type': p.contentType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': String(bytes.length),
      });
      return res.status(200).end(bytes);
    }),
  );
  r.post(
    '/reservations',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'user');
      const b = req.body ?? {};
      objectFields(b, ['equipmentId', 'start', 'end', 'expectedRateCents']);
      pathId(b.equipmentId);
      const data = await atomic(client, db, req, u, async (s) => {
        const at = now();
        await expireReservations(db, s, at);
        await touchEquipment(db, s, b.equipmentId);
        const e = await getEquipment(db, b.equipmentId, s);
        ensure(e.status === 'ready', 409, 'Oprema nije dostupna za rezervisanje.');
        ensure(
          Number.isSafeInteger(b.start) &&
            Number.isSafeInteger(b.end) &&
            Number.isFinite(new Date(b.start).getTime()) &&
            Number.isFinite(new Date(b.end).getTime()) &&
            b.start % 60_000 === 0 &&
            b.end % 60_000 === 0,
          422,
          'Izaberite termin sa preciznošću do minuta.',
        );
        ensure(b.start >= at, 422, 'Početak rezervacije ne može biti u prošlosti.');
        ensure(b.end > b.start, 422, 'Završetak mora biti posle početka.');
        ensure(
          Number.isSafeInteger(b.expectedRateCents) && b.expectedRateCents === e.rateCents,
          409,
          'Satnica je promenjena. Osvežite cenu i ponovo potvrdite.',
        );
        const rows = await c(db, names.reservations)
          .find({ equipmentId: e._id, status: { $in: busyStatuses } }, { session: s })
          .toArray();
        ensure(
          !rows.some((x) => x.status === 'active' && at >= x.end),
          409,
          'Prethodni korisnik kasni sa vraćanjem.',
        );
        ensure(
          !rows.some((x) => overlaps(b.start, b.end, startOf(x), x.end)),
          409,
          'Termin se preklapa sa rezervacijom ili aktivnim korišćenjem.',
        );
        const id = newId();
        await c(db, names.reservations).insertOne(
          {
            _id: id,
            userId: u.id,
            equipmentId: e._id,
            equipmentName: e.name,
            start: b.start,
            end: b.end,
            rateCents: e.rateCents,
            status: 'confirmed',
            actualStart: null,
            actualEnd: null,
            totalCents: 0,
            photoIds: [],
            reason: '',
            createdAt: at,
          },
          { session: s },
        );
        return { id };
      });
      return ok(res, data, 201);
    }),
  );
  r.post(
    '/reservations/:id/pickup',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'user');
      objectFields(req.body ?? {}, []);
      const id = pathId(req.params.id);
      const data = await atomic(client, db, req, u, async (s) => {
        const at = now();
        await expireReservations(db, s, at);
        const reserve = await c(db, names.reservations).findOne(
          { _id: id, userId: u.id },
          { session: s },
        );
        ensure(reserve, 404, 'Rezervacija nije pronađena.');
        if (reserve.status === 'active') return { id: reserve._id };
        ensure(reserve.status === 'confirmed', 409, 'Rezervacija više ne može da se preuzme.');
        ensure(
          at >= reserve.start - 3_600_000 && at < reserve.end,
          409,
          'Preuzimanje je dozvoljeno od jednog sata pre početka do isteka termina.',
        );
        await touchEquipment(db, s, reserve.equipmentId);
        const e = await getEquipment(db, reserve.equipmentId, s);
        ensure(e.status === 'ready', 409, 'Oprema nije ispravna i ne može da se preuzme.');
        const all = await c(db, names.reservations)
          .find(
            { equipmentId: e._id, status: { $in: busyStatuses }, _id: { $ne: reserve._id } },
            { session: s },
          )
          .toArray();
        ensure(!all.some((x) => x.status === 'active'), 409, 'Oprema je još kod prethodnog korisnika.');
        ensure(
          !all.some((x) => overlaps(at, reserve.end, startOf(x), x.end)),
          409,
          'Ranije preuzimanje nije moguće jer dodatni period nije slobodan.',
        );
        await c(db, names.reservations).updateOne(
          { _id: reserve._id, status: 'confirmed' },
          { $set: { status: 'active', actualStart: at } },
          { session: s },
        );
        await c(db, names.rentals).insertOne(
          {
            _id: newId(),
            reservationId: reserve._id,
            userId: u.id,
            equipmentId: reserve.equipmentId,
            equipmentName: reserve.equipmentName,
            start: reserve.start,
            end: reserve.end,
            startedAt: at,
            endedAt: null,
            rateCents: reserve.rateCents,
            seconds: 0,
            totalCents: 0,
            photoIds: [],
          },
          { session: s },
        );
        await c(db, names.notifications).insertOne(
          {
            _id: newId(),
            reservationId: reserve._id,
            userId: u.id,
            type: 'start',
            at,
            text: `${reserve.equipmentName}: iznajmljivanje je započeto.`,
          },
          { session: s },
        );
        return { id: reserve._id };
      });
      return ok(res, data, 201);
    }),
  );
  r.post(
    '/reservations/:id/capture',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'user');
      objectFields(req.body ?? {}, []);
      const id = pathId(req.params.id);
      const s = client.startSession();
      let ticket = '';
      try {
        await s.withTransaction(async () => {
          const reserve = await c(db, names.reservations).findOne(
            { _id: id, userId: u.id, status: 'active' },
            { session: s },
          );
          ensure(reserve, 409, 'Samo aktivno iznajmljivanje može da se vrati.');
          ticket = randomBytes(32).toString('base64url');
          await c(db, names.tickets).insertOne(
            {
              _id: createHash('sha256').update(ticket).digest('hex'),
              userId: u.id,
              reservationId: reserve._id,
              expiresAt: new Date(Date.now() + 15 * 60_000),
            },
            { session: s },
          );
        });
      } finally {
        await s.endSession();
      }
      return ok(res, { ticket });
    }),
  );
  r.post(
    '/reservations/:id/return',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'user');
      objectFields(req.body ?? {}, ['ticket', 'photo']);
      objectFields(req.body.photo, ['data']);
      const id = pathId(req.params.id);
      const data = await atomic(client, db, req, u, async (s) => {
        const reserve = await c(db, names.reservations).findOne(
          { _id: id, userId: u.id },
          { session: s },
        );
        ensure(reserve, 404, 'Rezervacija nije pronađena.');
        if (reserve.status === 'completed') return { id: reserve._id };
        ensure(reserve.status === 'active', 409, 'Ova rezervacija nije aktivna.');
        ensure(
          typeof req.body.ticket === 'string' && req.body.ticket.length <= 256,
          403,
          'Prvo pripremite snimanje kamerom.',
        );
        const ticketHash = createHash('sha256').update(req.body.ticket).digest('hex'),
          ticket = await c(db, names.tickets).findOne(
            { _id: ticketHash, userId: u.id, reservationId: id, expiresAt: { $gt: new Date() } },
            { session: s },
          );
        ensure(ticket, 403, 'Dozvola za snimanje je istekla. Otvorite kameru ponovo.');
        await touchEquipment(db, s, reserve.equipmentId);
        const photoId = await storePhoto(db, s, req.body.photo, 'return', u.id);
        const rental = await rentalForReservation(db, reserve, s);
        ensure(rental, 409, 'Nije pronađeno aktivno iznajmljivanje.');
        const at = now();
        ensure(at >= rental.startedAt, 409, 'Sat servera prethodi preuzimanju. Pokušajte ponovo.');
        const seconds = wholeSeconds(rental.startedAt, at),
          total = amountForSeconds(rental.rateCents, seconds);
        await c(db, names.rentals).updateOne(
          { _id: rental._id, endedAt: null },
          { $set: { endedAt: at, seconds, totalCents: total, photoIds: [photoId] } },
          { session: s },
        );
        await c(db, names.reservations).updateOne(
          { _id: reserve._id, status: 'active' },
          { $set: { status: 'completed', actualEnd: at, totalCents: total, photoIds: [photoId] } },
          { session: s },
        );
        await c(db, names.notifications).insertOne(
          {
            _id: newId(),
            reservationId: id,
            userId: u.id,
            type: 'end',
            at,
            totalCents: total,
            text: `${reserve.equipmentName}: vraćena oprema. Konačan iznos ${(total / 100).toLocaleString('sr-Latn-RS', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RSD.`,
          },
          { session: s },
        );
        await c(db, names.tickets).deleteOne({ _id: ticketHash }, { session: s });
        return { id: reserve._id };
      });
      return ok(res, data);
    }),
  );
  r.post(
    '/problems',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'user');
      const b = req.body ?? {};
      objectFields(b, ['equipmentId', 'description', 'photo'], ['reservationId']);
      objectFields(b.photo, ['data']);
      pathId(b.equipmentId);
      ensure(
        b.reservationId === undefined ||
          b.reservationId === null ||
          typeof b.reservationId === 'string',
        400,
        'Povezano iznajmljivanje nije ispravno.',
      );
      ensure(
        typeof b.description === 'string' &&
          b.description.trim().length >= 1 &&
          b.description.trim().length <= 500,
        422,
        'Opis mora imati od 1 do 500 znakova.',
      );
      const data = await atomic(client, db, req, u, async (s) => {
        const at = now();
        await touchEquipment(db, s, b.equipmentId);
        const e = await getEquipment(db, b.equipmentId, s);
        let reservationId: string | null = null;
        if (b.reservationId) {
          const rv = await c(db, names.reservations).findOne(
            {
              _id: pathId(b.reservationId),
              userId: u.id,
              equipmentId: e._id,
              status: { $in: ['active', 'completed'] },
            },
            { session: s },
          );
          ensure(rv, 404, 'Povezano korišćenje nije dostupno ovom nalogu.');
          reservationId = rv._id;
        }
        const photoId = await storePhoto(db, s, b.photo, 'problem', u.id),
          id = newId();
        await c(db, names.problems).insertOne(
          {
            _id: id,
            equipmentId: e._id,
            userId: u.id,
            reservationId,
            description: b.description.trim(),
            photoIds: [photoId],
            at,
            status: 'new',
            version: 1,
            decision: null,
          },
          { session: s },
        );
        return { id };
      });
      return ok(res, data, 201);
    }),
  );
  r.post(
    '/equipment',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'admin');
      const b = req.body ?? {};
      objectFields(b, ['id', 'name', 'type', 'description', 'rateCents', 'status', 'photo']);
      objectFields(b.photo, ['data']);
      checkEquipment(b, true);
      const data = await atomic(client, db, req, u, async (s) => {
        const id = pathId(b.id.trim());
        ensure(
          !(await c(db, names.equipment).findOne({ _id: id }, { session: s })),
          409,
          'Oznaka primerka već postoji.',
        );
        const photoId = await storePhoto(db, s, b.photo, 'catalog', null);
        await c(db, names.equipment).insertOne(
          {
            _id: id,
            name: b.name.trim(),
            type: b.type.trim(),
            description: b.description.trim(),
            rateCents: b.rateCents,
            photoId,
            status: b.status,
            version: 1,
            createdAt: now(),
          },
          { session: s },
        );
        return { id };
      });
      return ok(res, data, 201);
    }),
  );
  r.put(
    '/equipment/:id',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'admin');
      const b = req.body ?? {};
      objectFields(b, ['name', 'type', 'description', 'rateCents', 'expectedVersion'], ['photo']);
      if (Object.hasOwn(b, 'photo')) objectFields(b.photo, ['data']);
      checkEquipment(b, false);
      const data = await atomic(client, db, req, u, async (s) => {
        const id = pathId(req.params.id);
        await touchEquipment(db, s, id);
        const e = await getEquipment(db, id, s);
        ensure(
          b.expectedVersion === e.version,
          409,
          'Oprema je izmenjena. Osvežite podatke i ponovo potvrdite.',
        );
        const fields: any = {
          name: b.name.trim(),
          type: b.type.trim(),
          description: b.description.trim(),
          rateCents: b.rateCents,
          version: e.version + 1,
        };
        if (b.photo) fields.photoId = await storePhoto(db, s, b.photo, 'catalog', null);
        await c(db, names.equipment).updateOne({ _id: id }, { $set: fields }, { session: s });
        return { id };
      });
      return ok(res, data);
    }),
  );
  r.post(
    '/equipment/:id/status',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'admin');
      const b = req.body ?? {};
      objectFields(b, ['status', 'reason', 'expectedVersion', 'expectedImpact', 'expectedActive']);
      ensure(statuses.includes(b.status), 422, 'Izaberite važeći status.');
      ensure(
        typeof b.reason === 'string' && b.reason.trim().length >= 1 && b.reason.trim().length <= 500,
        422,
        'Unesite razlog promene statusa.',
      );
      const data = await atomic(client, db, req, u, async (s) => {
        const id = pathId(req.params.id),
          at = now();
        await expireReservations(db, s, at);
        await touchEquipment(db, s, id);
        const x = await resultSets(db, id, b.status, s);
        expectedSets(b, x);
        for (const rv of x.affected)
          await c(db, names.reservations).updateOne(
            { _id: rv._id, status: 'confirmed' },
            {
              $set: {
                status: 'cancelled',
                reason: `Nedostupnost opreme: ${b.reason.trim()} Nema naknade.`,
                totalCents: 0,
              },
            },
            { session: s },
          );
        await c(db, names.equipment).updateOne(
          { _id: id },
          {
            $set: {
              status: b.status,
              statusReason: b.reason.trim(),
              statusAt: at,
              statusBy: u.id,
              version: x.e.version + 1,
            },
          },
          { session: s },
        );
        return { id };
      });
      return ok(res, data);
    }),
  );
  r.post(
    '/problems/:id/decision',
    failRoute(async (req, res) => {
      const u = me(res);
      role(u, 'admin');
      const b = req.body ?? {};
      objectFields(b, [
        'status',
        'reason',
        'expectedVersion',
        'expectedImpact',
        'expectedActive',
        'expectedProblemVersion',
      ]);
      ensure(statuses.includes(b.status), 422, 'Izaberite važeći status.');
      ensure(
        typeof b.reason === 'string' && b.reason.trim().length >= 1 && b.reason.trim().length <= 500,
        422,
        'Unesite obrazloženje odluke.',
      );
      const data = await atomic(client, db, req, u, async (s) => {
        const at = now(),
          p = await c(db, names.problems).findOne({ _id: pathId(req.params.id) }, { session: s });
        ensure(p, 404, 'Prijava nije pronađena.');
        ensure(
          p.status === 'new' && p.version === b.expectedProblemVersion,
          409,
          'Prijava je već obrađena ili izmenjena.',
        );
        ensure(
          Array.isArray(p.photoIds) && p.photoIds.length > 0,
          409,
          'Prijava nema fotografiju dokaza i ne može biti obrađena.',
        );
        for (const photoId of p.photoIds) {
          const photo = await c(db, names.photos).findOne(
            { _id: photoId, kind: 'problem', ownerId: p.userId },
            { session: s },
          );
          ensure(photo, 409, 'Fotografija dokaza nije dostupna. Ponovo proverite prijavu.');
          try {
            const bytes = Buffer.isBuffer(photo.bytes)
              ? photo.bytes
              : Buffer.from(photo.bytes?.buffer ?? photo.bytes);
            await sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' }).rotate().toBuffer();
          } catch {
            err(409, 'Fotografija dokaza nije čitljiva. Prijava ostaje nova.');
          }
        }
        await expireReservations(db, s, at);
        await touchEquipment(db, s, p.equipmentId);
        const x = await resultSets(db, p.equipmentId, b.status, s);
        expectedSets(b, x);
        for (const rv of x.affected)
          await c(db, names.reservations).updateOne(
            { _id: rv._id, status: 'confirmed' },
            {
              $set: {
                status: 'cancelled',
                reason: `Nedostupnost opreme: ${b.reason.trim()} Nema naknade.`,
                totalCents: 0,
              },
            },
            { session: s },
          );
        await c(db, names.equipment).updateOne(
          { _id: p.equipmentId },
          {
            $set: {
              status: b.status,
              statusReason: b.reason.trim(),
              statusAt: at,
              statusBy: u.id,
              version: x.e.version + 1,
            },
          },
          { session: s },
        );
        await c(db, names.problems).updateOne(
          { _id: p._id, status: 'new', version: p.version },
          {
            $set: {
              status: 'resolved',
              decision: { status: b.status, reason: b.reason.trim(), adminId: u.id, at },
            },
            $inc: { version: 1 },
          },
          { session: s },
        );
        return { id: p._id };
      });
      return ok(res, data);
    }),
  );
  return r;
}
function withoutId(x: any) {
  const { _id, ...rest } = x;
  return { id: String(_id), ...rest };
}
function checkEquipment(b: any, add: boolean) {
  ensure(b && typeof b === 'object', 400, 'Podaci opreme nisu ispravni.');
  if (add)
    ensure(
      typeof b.id === 'string' && b.id.trim().length > 0 && b.id.trim().length <= 80,
      422,
      'Oznaka primerka je obavezna.',
    );
  for (const k of ['name', 'type', 'description'])
    ensure(
      typeof b[k] === 'string' &&
        b[k].trim().length > 0 &&
        (k === 'description' ? b[k].trim().length <= 2000 : b[k].trim().length <= 200),
      422,
      `Polje „${k}” je obavezno.`,
    );
  ensure(
    Number.isSafeInteger(b.rateCents) && b.rateCents > 0 && b.rateCents <= 100_000_000,
    422,
    'Satnica mora biti pozitivan iznos u parama.',
  );
  if (add) ensure(statuses.includes(b.status), 422, 'Izaberite važeći status.');
}
