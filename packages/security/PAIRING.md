# Device pairing security

The security package provides cryptographic primitives only. Persistence and lifecycle enforcement belong in the API service.

## Pairing code format
- 12 characters from the unambiguous 32-character alphabet (60 bits of entropy).
- Generate with the Node.js cryptographic random number generator.
- Display the raw code only once to the authenticated device owner.
- Persist only the HMAC-SHA256 digest from hashPairingCode().
- Keep the pepper in a secret manager/environment variable; it must be at least 32 bytes and must never be stored in the database.
- Verify candidates with verifyPairingCode(), which uses constant-time digest comparison.

## Required API lifecycle controls
The API must enforce all of these transactionally; the primitive functions do not create or consume sessions:
1. Short expiry (recommended 5 minutes).
2. One-time consumption with a conditional UPDATE/transaction so concurrent claims cannot both succeed.
3. Per-session and per-IP/device attempt limits; apply progressive backoff and revoke after repeated failures.
4. Bind a pairing session to the authenticated organization and initiating user.
5. Do not log raw codes, request bodies containing codes, or credential material.
6. On successful enrollment, issue a unique device credential, store only its digest, and invalidate the pairing session.
7. Revoke credentials by incrementing device credential version and closing active relay sessions.

No pairing endpoint or agent enrollment flow is enabled yet. Do not interpret these primitives as a complete enrollment implementation.
