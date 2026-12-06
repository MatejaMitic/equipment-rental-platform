import { access } from 'node:fs/promises';
import { createApp } from './app';
import { openDatabase, portNumber } from './database';

const port = portNumber(process.env.PORT, 4173);
const host = process.env.HOST ?? '127.0.0.1';
try {
  await access('dist/index.html');
} catch {
  throw new Error('Prvo izgradite klijente komandom npm run build.');
}
const database = await openDatabase();
try {
  const app = await createApp(database.client, database.db);
  const http = await new Promise<ReturnType<typeof app.listen>>((done, reject) => {
    const server = app.listen(port, host, () => done(server));
    server.once('error', reject);
  });
  console.log('Inventar opreme je spreman na http://' + host + ':' + port + '/ i /admin');
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    http.close();
    http.closeAllConnections();
    await database.close();
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
} catch (error) {
  await database.close();
  throw error;
}
