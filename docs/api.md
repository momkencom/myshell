# API Contract (Phase 1)

Version prefix: /v1

Planned resources:
- POST /v1/pairing-sessions
- POST /v1/agents/enroll
- POST /v1/agents/heartbeat
- GET /v1/devices and GET /v1/devices/:id
- POST /v1/devices/:id/revoke
- GET /v1/policies/:deviceId
- GET /v1/audit-events

All routes require authentication except the narrowly scoped enrollment exchange. Enforce ownership and tenant membership server-side.
