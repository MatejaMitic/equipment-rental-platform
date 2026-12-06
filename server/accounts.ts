import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type { Db } from 'mongodb';
import type { User } from '../shared/contract';

type Account = Omit<User, 'id'> & { _id: string; passwordHash: string; authVersion: number };
type Session = { _id: string; userId: string; authVersion: number; expiresAt: Date };

export function failure(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}
function fields(value: unknown, names: string[]): Record<string, string> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !names.includes(k))
  )
    throw failure(400, 'Zahtev sadrži nedozvoljeno polje.');
  const data = value as Record<string, unknown>;
  for (const name of names)
    if (typeof data[name] !== 'string' || data[name].length === 0 || data[name].length > 1024)
      throw failure(400, 'Popunite sva obavezna polja.');
  return data as Record<string, string>;
}
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((done, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, result) =>
      error ? reject(error) : done(result),
    ),
  );
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + '.' + (await derive(password, salt)).toString('hex');
}
async function matches(password: string, stored: string) {
  const [salt, expected] = stored.split('.');
  return timingSafeEqual(await derive(password, salt), Buffer.from(expected, 'hex'));
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export function publicUser(u: Account): User {
  const { _id: id, username, role, firstName, lastName, email, phone } = u;
  return { id, username, role, firstName, lastName, email, phone };
}
export async function initAccounts(db: Db) {
  await db.collection('users').createIndex({ username: 1 }, { unique: true });
  await db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}
export function accountRouter(db: Db) {
  const router = Router();
  const accounts = db.collection<Account>('users'),
    sessions = db.collection<Session>('sessions');
  const dummyHash = '0'.repeat(32) + '.' + '0'.repeat(128);
  const getToken = (auth?: string) => /^Bearer ([A-Za-z0-9_-]{43})$/.exec(auth ?? '')?.[1];
  router.post('/login', async (req, res) => {
    const { username, password, app } = fields(req.body, ['username', 'password', 'app']);
    const u = await accounts.findOne({ username: username.trim() });
    const correct = await matches(password, u?.passwordHash ?? dummyHash);
    if (!u || !correct || app !== u.role)
      throw failure(401, 'Prijava nije uspela. Proverite podatke i izabranu aplikaciju.');
    const token = randomBytes(32).toString('base64url');
    await sessions.insertOne({
      _id: digest(token),
      userId: u._id,
      authVersion: u.authVersion,
      expiresAt: new Date(Date.now() + 12 * 3600000),
    });
    res.json({ token });
  });
  router.post('/logout', async (req, res) => {
    const token = getToken(req.get('authorization'));
    if (token) await sessions.deleteOne({ _id: digest(token) });
    res.json({ ok: true });
  });
  router.use(async (req, res, next) => {
    const token = getToken(req.get('authorization'));
    const session =
      token && (await sessions.findOne({ _id: digest(token), expiresAt: { $gt: new Date() } }));
    const u =
      session && (await accounts.findOne({ _id: session.userId, authVersion: session.authVersion }));
    if (!u) throw failure(401, 'Sesija je istekla. Prijavite se ponovo.');
    res.locals.user = publicUser(u);
    res.locals.authVersion = u.authVersion;
    next();
  });
  router.put('/profile', async (req, res) => {
    const data = fields(req.body, ['firstName', 'lastName', 'email', 'phone']);
    const { firstName, lastName, email, phone } = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, v.trim()]),
    );
    if (!firstName || !lastName) throw failure(400, 'Unesite ime i prezime.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))
      throw failure(400, 'Unesite ispravnu email adresu.');
    if (!/^\+?[\d -]+$/.test(phone) || !/^\d{6,15}$/.test(phone.replace(/\D/g, '')))
      throw failure(
        400,
        'Telefon mora sadržati 6–15 cifara. Dozvoljeni su razmaci, crtice i početni +.',
      );
    const result = await accounts.updateOne(
      { _id: res.locals.user.id, authVersion: res.locals.authVersion },
      { $set: { firstName, lastName, email, phone } },
    );
    if (!result.matchedCount) throw failure(401, 'Sesija je istekla. Prijavite se ponovo.');
    res.json({ id: res.locals.user.id });
  });
  router.post('/password', async (req, res) => {
    const { currentPassword, newPassword, confirmation } = fields(req.body, [
      'currentPassword',
      'newPassword',
      'confirmation',
    ]);
    const u = await accounts.findOne({ _id: res.locals.user.id, authVersion: res.locals.authVersion });
    if (!u || !(await matches(currentPassword, u.passwordHash)))
      throw failure(400, 'Postojeća lozinka nije ispravna.');
    if ([...newPassword].length < 8 || newPassword === currentPassword || newPassword !== confirmation)
      throw failure(
        400,
        'Nova lozinka mora imati najmanje osam znakova, razlikovati se od stare i poklapati se sa ponovljenim unosom.',
      );
    const result = await accounts.updateOne(
      { _id: u._id, authVersion: u.authVersion },
      { $set: { passwordHash: await hashPassword(newPassword) }, $inc: { authVersion: 1 } },
    );
    if (!result.modifiedCount)
      throw failure(409, 'Lozinka je u međuvremenu promenjena. Prijavite se ponovo.');
    res.json({ id: u._id });
  });
  return router;
}
