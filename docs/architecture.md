# Architecture

## Components

- `web/` contains the React 19 and TypeScript user and administrator interfaces. Vite builds the browser assets and emits a service worker that caches the app shell, fonts, icons, and built JavaScript/CSS.
- `server/` contains the Express API, account/session handling, domain rules, MongoDB startup, and initial data seeding.
- `shared/contract.ts` defines types shared by the browser and server.
- `tests/` contains domain, API, database integration, and Playwright browser coverage.
- `android/` and the root Capacitor configuration wrap the web client for Android.
- `seed/` holds the initial catalog photos. See [third-party notices](../THIRD_PARTY_NOTICES.md) for their creators and licenses.

`npm start` serves the built client and API from one origin. The user entry point is `/`; the administrator entry point is `/admin`; API endpoints are under `/api`. `/api/health` provides a local readiness check.

## Request and data flow

The browser communicates with the API through `web/src/transport.ts`. The server validates inputs and permissions before applying domain operations. The UI distinguishes the user and administrator roles, while the server repeats the authorization and ownership checks for every protected action.

MongoDB stores accounts, hashed sessions, equipment, reservations, rental records, image bytes, issue reports, notifications, and idempotent operation results. Startup seeds demo accounts and four sample items once. The sample laptop begins in maintenance; new records and photos are stored in the database.

The default local database runner starts MongoDB 8 with a single-node replica set and persistent WiredTiger data. Transactions are used for related writes, and the API requires a replica set or MongoDB router when connecting to an external database. The optional Compose configuration uses its own persistent volume.

Reservations use server-controlled time and reject overlapping intervals for the same physical item. A reservation stores the hourly rate at confirmation, so later catalog price changes do not alter it. Rental totals use whole elapsed seconds and are calculated on the server. Return photos and issue evidence are validated and stored with the associated records.

## Authentication and boundaries

Login creates a random bearer token; only its digest is stored with a 12-hour expiry. Passwords are stored as salted scrypt-derived hashes. The API enforces roles, ownership, and valid record transitions. Mutating operations use idempotency keys so a retry can recover a completed result instead of duplicating a write.

The default web and bundled database listeners bind to loopback. Browser access to the camera requires localhost or another secure context. The service worker caches static app resources and can serve the shell after a network interruption; API requests are not cached, so reservations, reports, login, and other server-backed actions require a connection.

The Android wrapper uses Capacitor for native camera capture and API transport. Its local demo flow can use `adb reverse` to reach a server on the connected development computer. See the [README](../README.md#android) for setup and verification limits.
