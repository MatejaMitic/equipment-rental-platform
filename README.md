# Equipment Rental Platform

A browser-based equipment rental application with a Serbian-language interface branded **Inventar opreme**. Users browse equipment, reserve available time slots, record pickups and returns, and report problems. Administrators manage equipment, review reports, and inspect the effect of maintenance decisions on reservations.

Highlights include role-based access; an availability calendar and conflict-checked reservations; pickup and return records with photo evidence; per-second rental duration and server-calculated pricing; user history and notifications; catalog and maintenance management; issue review with an affected-reservations preview; and a Progressive Web App that caches its static app shell.

[Technical overview (PDF)](docs/technical-overview.pdf) · [Architecture](docs/architecture.md) · [Testing](docs/testing.md)

## Quick start

Requirements: Node.js 22.12 or newer and npm. The default setup downloads and runs MongoDB 8.0.17 locally; the database must support replica sets for transactions. From the repository root:

```sh
npm ci
npm run build
npm start
```

Open [the user app](http://127.0.0.1:4173/) or [the admin app](http://127.0.0.1:4173/admin). The API and bundled MongoDB bind to loopback by default. On first run, MongoDB is downloaded into `.cache/mongodb`; persistent records are stored in `.runtime/mongo`.

### Local demo accounts

These seeded accounts are for local evaluation only. Change their passwords before using a shared environment, and do not expose the default server to an untrusted network.

| Role | Username | Password |
| --- | --- | --- |
| User | `ana` or `marko` | `Demo1234!` |
| Admin | `admin` | `Admin1234!` |

## Configuration

Copy `.env.example` to `.env` to override local settings. The server reads this file at startup.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP listen address. Keep loopback for a local demo. |
| `PORT` | `4173` | HTTP port. |
| `DB_PATH` | `.runtime/mongo` | Persistent data directory for the bundled MongoDB process. |
| `MONGO_PORT` | `27173` | Loopback port for bundled MongoDB. |
| `MONGODB_VERSION` | `8.0.17` | Version downloaded by the local database runner. |
| `MONGOD_BINARY` | — | Optional absolute path to a compatible `mongod` executable. |
| `MONGODB_URI` | — | Optional URI for an existing replica set or MongoDB router. Standalone MongoDB is not sufficient for transactions. |
| `DB_NAME` | `inventar` | Database name. |
| `VITE_NATIVE_API` | — | Optional Android API base URL, set before building/syncing Android. |

For the optional Compose database, start MongoDB with `docker compose up -d --wait`, set `MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0` in `.env`, then run `npm start`. `docker compose stop` preserves its volume.

## Architecture and guides

React 19 and TypeScript provide the user and admin interfaces. Vite builds the web assets and the offline app shell; Express 5 serves the assets and `/api`; MongoDB stores users, sessions, equipment, reservations, rentals, photos, issues, notifications, and idempotent operations. Shared TypeScript contracts are in `shared/contract.ts`.

See [architecture](docs/architecture.md) for data flows and security boundaries, [testing](docs/testing.md) for test commands and current validation scope, [contributing](CONTRIBUTING.md), [security reporting](SECURITY.md), and [third-party notices](THIRD_PARTY_NOTICES.md).

## Checks

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
```

The browser suite uses Playwright and a local browser with a fake camera device. The selected channel is configurable with `RENTAL_BROWSER_CHANNEL` (default: `chrome`). See [testing](docs/testing.md) for prerequisites and notes.

## Android

The repository includes a Capacitor Android project. To build a debug APK, install JDK 21 and Android SDK Platform 35/build tools, configure `JAVA_HOME` and `ANDROID_HOME`, then run:

```sh
npm run android:apk
```

The generated APK path is `android/app/build/outputs/apk/debug/app-debug.apk`. An APK has not yet been built for this export, and installation, camera behavior, and operation on a physical Android phone have not been verified. For a local USB demonstration, run the web server, connect a device with USB debugging enabled, and use `adb reverse tcp:4173 tcp:4173`; open `http://localhost:4173/` on the device. For a different API address, set `VITE_NATIVE_API` before `npm run android:sync`.

## License

No license has been granted for this repository. See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled assets and their separate terms.
