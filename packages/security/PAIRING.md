# Device pairing security

The security package contains cryptographic primitives and a persistence-agnostic pairing lifecycle service. The service generates one-time credentials and delegates all state transitions to a store contract. It does not provide a database adapter or an HTTP endpoint.

## Pairing code format
- 12 characters from the unambiguous 32-character alphabet (60 bits of entropy).
- Generate with the Node.js cryptographic random number generator.
- Display the raw code only once to the authenticated device owner.
- Persist only the HMAC-SHA256 digest from `hashPairingCode()`.
- Keep the pepper in a secret manager/environment variable; it must be at least 32 bytes and must never be stored in the database.

## Lifecycle service

`src/pairing-lifecycle.ts` provides:
- `createPairingSession()`: creates a code, hashes it, and asks the store to persist the digest with an expiry no longer than five minutes.
- `consumePairingSession()`: validates the submitted code format, generates a 256-bit device credential, passes only its HMAC digest to the store, and returns the raw credential only after successful enrollment.
- A maximum of five failed attempts is passed to the store for enforcement.

Enrollment submits both the opaque session ID and the code. This is required to count wrong-code attempts without persisting or logging the submitted secret.\n\nThe `PairingStore.consumeAndEnroll()` implementation is a security-critical transaction boundary. A production adapter MUST, in one database transaction:
1. Match the code digest within the requested organization.
2. Reject consumed, expired, or locked sessions.
3. Increment failed attempts on a failed claim and enforce the maximum.
4. Atomically mark a valid session consumed so concurrent requests cannot both win.
5. Create the device, its default read-only policy, the credential digest, and a redacted audit event.
6. Roll back every write if any step fails.

The store must also ensure organization/user membership authorization before session creation, rate-limit by IP and session, and never log raw pairing codes or credentials. The credential pepper must be at least 32 bytes and remain outside the database.

## Remaining integration work

- Complete PostgreSQL/Drizzle adapter verification with real database integration tests for concurrent claims and rollback.
- Add authenticated API endpoints and organization membership checks.
- Add per-IP throttling and progressive backoff.
- Add device credential rotation/revocation and close active relay sessions.
- Add integration tests against PostgreSQL, including concurrent consume attempts and rollback behavior.

No pairing endpoint or agent enrollment flow is enabled. A PostgreSQL/Drizzle adapter now exists, including owner/admin checks, row-locked claims, failed-attempt accounting and atomic enrollment writes. It is not production-ready until real PostgreSQL integration tests, API authorization, IP rate limiting and migration/deployment verification are complete.
