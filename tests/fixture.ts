import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { openDatabase } from '../server/database';

async function unusedPort() {
  const s = createServer();
  await new Promise<void>((ok, fail) => s.listen(0, '127.0.0.1', ok).once('error', fail));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((ok) => s.close(() => ok()));
  return port;
}
export async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'rental-test-')),
    port = await unusedPort();
  const options = { directory, port, name: 'provera', uri: '' };
  let database = await openDatabase(options),
    http: Server;
  let url = '';
  async function listen() {
    const app = await createApp(database.client, database.db);
    http = await new Promise<Server>((ok, fail) => {
      const s = app.listen(0, '127.0.0.1', () => ok(s));
      s.once('error', fail);
    });
    url = 'http://127.0.0.1:' + (http.address() as AddressInfo).port;
  }
  async function stop() {
    try {
      if (http) await new Promise<void>((ok) => http.close(() => ok()));
    } finally {
      await database.close();
    }
  }
  try {
    await listen();
  } catch (err) {
    await database.close();
    throw err;
  }
  return {
    get url() {
      return url;
    },
    get db() {
      return database.db;
    },
    directory,
    restart: async () => {
      await stop();
      database = await openDatabase(options);
      await listen();
    },
    stop,
  };
}
