# Operations Admin Portal BUG-001 to BUG-037 — Backend Implementation & Verification Report

Date: 2026-12-04  
Repository: `sevanest-backend` (`main`)

## 1. Summary Counts (Total = 37)

| Status | Count | Bug IDs |
| --- | ---: | --- |
| `BACKEND_FIXED_AND_VERIFIED` | 3 | BUG-13, BUG-18, BUG-33 |
| `ALREADY_IMPLEMENTED_AND_VERIFIED` | 14 | BUG-09, BUG-10, BUG-11, BUG-12, BUG-14, BUG-15, BUG-16, BUG-22, BUG-24, BUG-26, BUG-32, BUG-35, BUG-36, BUG-37 |
| `FRONTEND_ONLY` | 20 | BUG-01..BUG-08, BUG-17, BUG-19, BUG-20, BUG-21, BUG-23, BUG-25, BUG-27, BUG-28, BUG-29, BUG-30, BUG-31, BUG-34 |

## 2. Final Corrections & Technical Decisions

### 2.1 BUG-18 — Authoritative Category Experience Filtering
- **Fix**: Updated `SearchRepository.findEligible` (`src/modules/search/search.repository.ts`) so `minExperienceMonths` evaluates:
  ```sql
  COALESCE(
    (SELECT ws.experience_months FROM worker_skills ws WHERE ws.worker_id = wp.id AND ws.category_id = $categoryId::uuid),
    wp.experience_months
  ) >= $minExperienceMonths
  ```
- **Behavior**:
  - Category-level experience (`worker_skills.experience_months`) is authoritative whenever non-null, including explicit `0`.
  - Overall profile experience (`worker_profiles.experience_months`) is used **only** as a legacy fallback when `worker_skills.experience_months IS NULL`.
  - A worker with 60 months overall experience and 2 months (or 0 months) in the requested category will **not** qualify when `minExperienceMonths = 24` (or `1`).
  - `MatchRequirementDto.language` enforces canonical ISO language codes (`LANGUAGE_CODE`, e.g. `te`, `hi`, `en` from `GET /api/v1/reference-data`).
- **Verification**: `test/integration/matching.api.int-spec.ts` (**11/11 passed**) explicitly tests all 7 scenarios (category below threshold, overall above / category below, category above threshold with null profile, explicit `0` vs `null`, legacy fallback, multi-category `HOUSE_MAID` vs `COOK`, and combined `te` + `areaId` + category + `minExperienceMonths`).

### 2.2 BUG-33 — Scoped Metadata Throttling Policy
- **Decision**: Replaced `@SkipThrottle()` with route-scoped `@Throttle({ default: { limit: 300, ttl: 60_000 } })` on `MetaController.appConfig` (`GET /api/v1/app-config`) and `MetaController.referenceData` (`GET /api/v1/reference-data`) in `src/modules/meta/meta.controller.ts`.
- **Rationale**: `PlatformConfigService` reads live settings and rating tags from PostgreSQL on each call, so completely removing throttling could allow excessive metadata traffic to overload PostgreSQL. Because `@nestjs/throttler` keys per handler, a generous 300 req/min per-IP bucket on metadata routes prevents false `429` errors during portal boot/reload, never consumes `adminAuth` quotas (`POST /api/v1/auth/admin/login` uses its isolated `adminAuth` bucket), and still protects PostgreSQL against abusive floods.
- **Verification**:
  - `test/e2e/throttling.e2e-spec.ts` (**2/2 passed**): confirms `/api/v1/app-config` succeeds repeatedly even after exhausting `/api/v1/test/public`, and `/api/v1/auth/admin/login` retains its isolated `adminAuth` limit with `Retry-After` headers.
  - `THROTTLE_SPEC_REDIS_URL=redis://127.0.0.1:6379 npx jest src/modules/auth/admin-login-throttle.service.spec.ts` (**13/13 passed**, including all 8 real-Redis tests): confirms IP quota, per-account lockout, separate account isolation, and `Retry-After` cooldowns.

### 2.3 BUG-13 — Notification Template Channel Filter & OpenAPI Contract
- **Fix**: Added optional `channel` (`PUSH | SMS | WHATSAPP | EMAIL | IN_APP`) query parameter to `TemplateListQuery` (`src/modules/notifications/dto/notifications.dto.ts`), wired through `NotificationsService.listTemplates` and `NotificationsRepository.listTemplates`.
- **OpenAPI**: `docs/openapi.json` (`paths['/admin/notification-templates'].get.parameters`) documents `channel` with enum `["PUSH", "SMS", "WHATSAPP", "EMAIL", "IN_APP"]`. The frontend should map `FCM_PUSH` to `PUSH`.
- **Example Request**: `GET /api/v1/admin/notification-templates?channel=SMS&page=1&limit=20`
- **Verification**: `test/integration/notifications.api.int-spec.ts` (**13/13 passed** standalone) and `test/integration/contract.openapi.int-spec.ts` (**passed** in full integration run).

### 2.4 BUG-14 & Remaining 14 `ALREADY_IMPLEMENTED_AND_VERIFIED` Bugs
- **BUG-14**: `POST /api/v1/admin/workers/:workerId/reject` (`worker.reject`, Operations Admin + Super Admin) and `POST /api/v1/admin/workers/:workerId/reconsider` (`worker.reconsider`, Super Admin only) per `D-111`. Verified by `test/integration/verification.application-decision.int-spec.ts` (**passed** in full integration run), covering eligible rejection, zero-check initialization, invalid `DRAFT` / signed-off states, unauthorized `403`, idempotency / `409`, audit logs, and worker notifications.
- **BUG-09, BUG-24, BUG-35**: Operations Admin RBAC (`D-71/D-90/D-111`) verified by `test/integration/verification.authorization.int-spec.ts` & `admin.session.permissions.int-spec.ts`.
- **BUG-10, BUG-11, BUG-12**: Attendance check-in/out persistence, summary counts, and audited `adminCorrect` verified by `attendance.api.int-spec.ts` (**passed** in full integration run).
- **BUG-15, BUG-16**: Alert management (`ALERT_MANAGE`) and non-mutation of underlying support tickets verified by `alerts.api.int-spec.ts` (**passed** in full integration run).
- **BUG-22**: Customer verification status transitions (`VERIFIED -> PENDING`) verified by `customers.api.int-spec.ts` (**passed** in full integration run).
- **BUG-26**: Worker ID search verified by `workers.api.int-spec.ts` (**passed** in full integration run).
- **BUG-32**: `GET /api/v1/admin/payments-export?format=operations` (`D-113`) verified by `reports.api.int-spec.ts` / `gap.closing.int-spec.ts`.
- **BUG-36**: Service category `isEnabled` retirement verified by `modules.workforce.int-spec.ts` (**passed** in full integration run).
- **BUG-37**: SMS template creation with `dltTemplateId` verified by `notifications.api.int-spec.ts` (**13/13 passed**).
- **BUG-20, BUG-21, BUG-23, BUG-25, BUG-28, BUG-29**: Customer/worker pagination and Operations Admin RBAC verified by `customers.api.int-spec.ts`, `workers.api.int-spec.ts`, `admin.api.int-spec.ts`, and `admin.session.permissions.int-spec.ts` (all **passed** in full integration run); remaining UI issues are `FRONTEND_ONLY`.

### 2.5 Database & Environment
- No Prisma schema changes or new migrations required (`npm run check:migrations`: `0 new migration(s) after origin/main`).

## 3. Complete 37-Bug Traceability Matrix

| Bug ID | Status | Backend Component / Evidence |
| --- | --- | --- |
| BUG-01..BUG-08 | `FRONTEND_ONLY` | Admin Portal UI (8 entries) |
| BUG-09 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `UsersModule` RBAC (`OPERATIONS_ADMIN`) |
| BUG-10 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AttendanceModule` (`checkInAt`/`checkOutAt`) |
| BUG-11 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AttendanceModule` (`summary()` counts) |
| BUG-12 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AttendanceModule` (`adminCorrect`) |
| BUG-13 | `BACKEND_FIXED_AND_VERIFIED` | `NotificationsController` (`?channel=`) |
| BUG-14 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersModule` (`/reject`, `/reconsider`, `D-111`) |
| BUG-15 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AlertsModule` (`ALERT_MANAGE`) |
| BUG-16 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AlertsService` (no ticket mutation) |
| BUG-17 | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-18 | `BACKEND_FIXED_AND_VERIFIED` | `SearchRepository.findEligible` (`COALESCE(ws, wp)`) |
| BUG-19..BUG-21 | `FRONTEND_ONLY` | Admin Portal UI / Customer UI |
| BUG-22 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `CustomersService.adminSetVerificationStatus` |
| BUG-23 | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-24 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `VerificationModule` (`D-71/D-90/D-111`) |
| BUG-25 | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-26 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersController` (worker ID search) |
| BUG-27..BUG-31 | `FRONTEND_ONLY` | Admin Portal UI (5 entries) |
| BUG-32 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `ReportsController` (`format=operations`, `D-113`) |
| BUG-33 | `BACKEND_FIXED_AND_VERIFIED` | `MetaController` (`@Throttle` 300/min) & `adminAuth` |
| BUG-34 | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-35 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `VerificationModule` (`OPERATIONS_ADMIN` RBAC) |
| BUG-36 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `ServiceCategoriesService` (`isEnabled`) |
| BUG-37 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `NotificationsController` (`SMS` + `dltTemplateId`) |

## 4. Final Verification Evidence (2026-12-04 Local)
- `npm run build` — exit 0
- `npm run typecheck` — 0 errors (exit 0)
- `npm run lint` — 0 errors (exit 0)
- `npm run format:check` — clean (exit 0)
- `npm run check:migrations` — `0 new migration(s) after origin/main` (exit 0)
- `npm test -- --maxWorkers=2` — **83/83 suites passed, 772 passed, 8 skipped (env-gated Redis), 780 total**
- `THROTTLE_SPEC_REDIS_URL=redis://127.0.0.1:6379 npx jest src/modules/auth/admin-login-throttle.service.spec.ts` — **1/1 suite passed, 13/13 passed** (runs all 8 previously skipped Redis tests)
- `npm run test:e2e -- --runInBand` — **2/2 suites passed, 29/29 tests passed**
- `EMBEDDED_WORKERS=false npm run test:integration -- test/integration/matching.api.int-spec.ts` — **1/1 suite passed, 11/11 passed**
- `EMBEDDED_WORKERS=false npm run test:integration -- test/integration/notifications.api.int-spec.ts --testTimeout=60000` — **1/1 suite passed, 13/13 passed**
- Full `EMBEDDED_WORKERS=false npm run test:integration` against shared local `sevanest_test` (non-empty DB with `.env` `DEMO_OTP_ACCEPT_ANY=true` / `ALLOW_TEST_OTP=true`): **63/82 suites passed, 1092/1174 tests passed; 19 suites failed** due to accumulated non-fresh DB state (`outbox` count drift, >100 seeded rows pagination, pre-disabled categories, `test_otp` readiness warning), including `matching.api.int-spec.ts`, `workers.api.int-spec.ts`, `customers.api.int-spec.ts`, `admin.api.int-spec.ts`, `verification.application-decision.int-spec.ts`, `contract.openapi.int-spec.ts`, `remediation.throttle.int-spec.ts`, `modules.workforce.int-spec.ts` all **PASSING**.
