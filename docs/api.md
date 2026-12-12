# API Contract (Phase 1)

Version prefix: `/v1`

## Planned resources

- `POST /v1/pairing-sessions` — authenticated organization owner/admin creates a session.
- `POST /v1/agents/enroll` — agent submits `sessionId`, one-time pairing code, device name and platform.
- `POST /v1/agents/heartbeat`
- `GET /v1/devices` and `GET /v1/devices/:id`
- `POST /v1/devices/:id/revoke`
- `GET /v1/policies/:deviceId`
- `GET /v1/audit-events`

## Pairing contract

The pairing code is returned once by session creation and is never persisted in plaintext. Enrollment must submit the opaque `sessionId` alongside the code. The session identifier allows the server to count failed attempts without storing or logging the submitted secret.

The PostgreSQL pairing store:
- requires owner/admin membership to create a session;
- scopes enrollment to both session ID and organization ID;
- serializes claims using a row lock;
- increments failed attempts for an incorrect code and locks after five failures;
- rejects expired or already-consumed sessions;
- consumes the session and creates the device, default read-only policy, credential digest and audit event in one transaction.

The raw device credential is returned only after the transaction commits successfully. Store only its HMAC digest. Never log pairing codes or device credentials.

## Authentication and tenancy

All management routes require authenticated identity and organization membership. Agent enrollment is the only narrowly scoped unauthenticated exchange and must be protected by session expiry, attempt limits, IP rate limiting and generic failure responses. Do not expose enrollment until those API controls and integration tests are implemented.
