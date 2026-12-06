# Testing and validation

## Prerequisites

Use Node.js 22.12 or newer and install the locked dependencies from the repository root:

```sh
npm ci
```

The database integration suite launches MongoDB in temporary directories and needs to download MongoDB on the first run unless a compatible binary is already available. The application itself uses `.runtime/mongo` for its default persistent local database; integration test data is isolated from that location.

## Commands

```sh
npm run typecheck
npm test
npm run build
npm run test:e2e
```

`npm run build` runs typechecking and then creates the Vite production bundle in `dist/`. `npm test` runs the Node test runner serially across `tests/*.test.ts`. The suites cover domain rules, API behavior, MongoDB transactions and persistence, authorization, reservations, and evidence handling.

The end-to-end suite uses Playwright with a browser channel selected by `RENTAL_BROWSER_CHANNEL`; the default is `chrome`. For example:

```sh
npx playwright install chromium
RENTAL_BROWSER_CHANNEL=chromium npm run test:e2e
```

The browser scenarios use a fake camera device and permission grant, not a physical camera. Playwright's browser binaries must be installed if unavailable in the environment. Browser recordings and failure artifacts are written under Playwright's configured output directory.

## Recorded validation scope

The anonymized application export was checked on 7 December 2026 with Node.js 24.18.0, MongoDB 8.0.17 and local Google Chrome. `npm run build` passed, including TypeScript checks; all 20 Node test-runner results passed; all eight Playwright browser scenarios passed together in a single run (50.9 seconds). The GitHub Actions workflow repeats the build, server tests and browser scenarios on Ubuntu with Playwright Chromium. A workflow definition is not itself a record of a successful remote run.

Android source is included, but the debug APK has not been built. Installation, native camera behavior, and operation on a physical Android phone remain unverified. Browser camera checks use a simulated video device. The Android build requirements and command are documented in the [README](../README.md#android).
