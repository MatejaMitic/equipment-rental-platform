# Contributing

Thank you for helping improve Equipment Rental Platform. Keep changes focused, preserve the Serbian-language product interface, and avoid including real personal data or private photographs in source, fixtures, logs, or screenshots.

## Development workflow

1. Use Node.js 22.12 or newer and install dependencies with `npm ci`.
2. Make changes in the relevant area: `web/` for the client, `server/` for the API and business rules, `shared/` for shared contracts, and `tests/` for automated checks.
3. Run the checks relevant to your change. Before submitting, run:

   ```sh
   npm run typecheck
   npm test
   npm run build
   npm run test:e2e
   ```

4. In your pull request, summarize the behavior changed, list checks run and their results, and call out any platform checks not performed.

## Implementation guidelines

- Keep authorization, ownership checks, server-side time, conflict detection, price snapshots, and transaction boundaries enforced by the API.
- Add or update focused regression tests when changing business behavior.
- Use fictional test data. Never commit credentials, tokens, `.env` files, local database directories, dependency folders, or generated build output.
- Preserve bundled asset attribution and license files. See [third-party notices](THIRD_PARTY_NOTICES.md).
- Do not claim physical-device, camera, deployment, or browser checks that were not actually run.
