import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MongoBinary } from 'mongodb-memory-server-core';
import { MongoClient } from 'mongodb';

export function portNumber(raw: string | undefined, fallback: number) {
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535)
    throw new Error('Port mora biti ceo broj između 1 i 65535.');
  return n;
}

async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const exit = new Promise<void>((done) => child.once('exit', () => done()));
  child.kill('SIGTERM');
  await exit;
}

export async function openDatabase(
  options: { uri?: string; directory?: string; port?: number; name?: string } = {},
) {
  const name = options.name ?? process.env.DB_NAME ?? 'inventar';
  const directory = resolve(options.directory ?? process.env.DB_PATH ?? '.runtime/mongo');
  const port = options.port ?? portNumber(process.env.MONGO_PORT, 27173);
  let uri = options.uri ?? process.env.MONGODB_URI;
  let child: ChildProcess | undefined;
  let client: MongoClient | undefined;
  try {
    if (!uri) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const binary = await MongoBinary.getPath({
        version: process.env.MONGODB_VERSION ?? '8.0.17',
        downloadDir: resolve('.cache/mongodb'),
        systemBinary: process.env.MONGOD_BINARY,
      });
      const log = await open(resolve(directory, 'mongod.log'), 'a', 0o600);
      child = spawn(
        binary,
        [
          '--dbpath',
          directory,
          '--bind_ip',
          '127.0.0.1',
          '--port',
          String(port),
          '--replSet',
          'inventar-rs',
          '--oplogSize',
          '64',
          '--wiredTigerCacheSizeGB',
          '0.25',
        ],
        { stdio: ['ignore', log.fd, log.fd] },
      );
      await log.close();
      let failed: Error | undefined;
      child.on('error', (error) => {
        failed = error;
      });
      const direct = new MongoClient('mongodb://127.0.0.1:' + port + '/?directConnection=true', {
        serverSelectionTimeoutMS: 25000,
      });
      try {
        await direct.connect();
        if (failed || child.exitCode !== null)
          throw (
            failed ?? new Error('mongod nije pokrenut. Proverite port i ' + directory + '/mongod.log')
          );
        // Never initialize an unrelated server that already owns the configured port.
        const info = await direct.db('admin').command({ serverStatus: 1 });
        if (info.pid !== child.pid) throw new Error('Izabrani port pripada drugom procesu baze.');
        try {
          await direct.db('admin').command({ replSetGetStatus: 1 });
        } catch (error) {
          if ((error as { code?: number }).code !== 94) throw error;
          await direct
            .db('admin')
            .command({
              replSetInitiate: { _id: 'inventar-rs', members: [{ _id: 0, host: '127.0.0.1:' + port }] },
            });
        }
      } finally {
        await direct.close();
      }
      uri = 'mongodb://127.0.0.1:' + port + '/?replicaSet=inventar-rs';
    }
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 25000 });
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid')
      throw new Error('Za transakcije je potreban MongoDB replica set.');
    const connected = client;
    return {
      client: connected,
      db: connected.db(name),
      close: async () => {
        await connected.close();
        await stop(child);
      },
    };
  } catch (error) {
    await client?.close();
    await stop(child);
    throw error;
  }
}
