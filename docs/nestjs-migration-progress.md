# NestJS Migration Progress

This document tracks implementation of the Express.js to NestJS migration plan.

## Phase 0: Preparation

- [x] Route groups and middleware inventory captured.
- [x] Docker and compose behavior captured for backend and sidecar services.
- [x] Internal service integrations identified (Rust, Java, Go, Kotlin).
- [x] Existing assertion matrix test retained.

## Phase 1: Scaffold NestJS

- [x] Added [nestjs-backend](../nestjs-backend/README.md) project scaffold.
- [x] Added core Nest entrypoint and app module.
- [x] Added config loading and environment validation.
- [x] Added database module and health module.

## Phase 2: Shared Cross-Cutting Concerns

- [x] Request IDs.
- [x] CORS parity.
- [x] Helmet security headers parity.
- [x] Validation pipes.
- [x] Global exception filter.
- [x] Global rate limiting parity.
- [x] Origin/CSRF guard parity.
- [x] Policy enforcement guard scaffold with OPA integration.
- [x] JWT guard scaffold for Nest-native endpoints.

## Phase 3: Route Groups by Domain

- [x] auth
- [x] accounts
- [x] cart
- [x] orders
- [x] products
- [x] cards
- [x] favorites
- [x] admin
- [x] subscriptions
- [x] operations and crypto-related endpoints

Implementation note: the temporary compatibility bridge was removed. Route groups are now registered as Nest controllers and modules; `nestjs-backend/test/legacy-route-map.test.ts` prevents the old route map from being reintroduced.

## Phase 4: Internal Service Integrations

- [x] Rust crypto adapter service.
- [x] Java invoice adapter service.
- [x] Go ops adapter service.
- [x] Kotlin subscriptions logic moved into NestJS; the Kotlin service and adapter were removed.

## Phase 5: Replace Express Runtime

- [x] Backend container startup command switched to `node dist/main.js` in the Nest image.
- [x] Docker build now compiles Nest TypeScript output.
- [x] Dist output used in runtime image.
- [x] Existing environment variable contract preserved.
- [x] Existing compose healthcheck path preserved (`/health`).

## Validation Artifacts

- Added Nest migration tests in `nestjs-backend/test/`.
- The old Express tree and its tests are no longer present; use the Nest regression tests and Docker security suite.

## Remaining Hardening Work

- [x] Ported non-router legacy server concerns into first-class Nest controllers/services:
    - `GET /health/services/events`
    - `GET /health/security/observability`
    - `GET /health/security/alerts`
    - `POST /health/security/alerts/dispatch`
    - `GET /health/services/ledger/verify`
    - `POST /health/services/events/bulk`
    - Service-events auth guard and policy-guard integration for protected endpoints
    - Background schedulers for incident retention and opt-in security-ledger archival (database copies only; see `nestjs-backend/README.md`)
- [x] Hardened Docker-backed end-to-end regression coverage in Titan V0.74 suite for Nest runtime security paths and restart resilience.
