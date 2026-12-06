# Security policy

## Supported use

This project is provided for local demonstration and development. The seeded accounts and default configuration are not suitable for a public or production deployment. The default HTTP server and bundled database listen on loopback; changing `HOST` can expose the app to other machines. Do not expose this setup directly to the internet.

## Reporting a vulnerability

Please do not disclose suspected vulnerabilities in a public issue. Use a private GitHub security advisory for this repository if that feature is available, or contact the repository maintainer through a private channel. Include the affected component, impact, and steps to reproduce with fictional or sanitized data. Do not include passwords, access tokens, real user records, or private photographs.

There is no guaranteed response time or security support commitment.

## Security notes

The API checks account role and record ownership, stores scrypt-derived password hashes, validates uploaded image content, and groups related writes in MongoDB transactions. These safeguards do not constitute a production security audit. A real deployment needs a threat review, HTTPS, protected database credentials, secure secret management, access controls, persistent storage, backups, and a plan for incident response.

Browser camera access requires a secure context or localhost. Offline app-shell caching does not make API-backed actions available offline, and a client must not treat an unconfirmed server write as complete.
