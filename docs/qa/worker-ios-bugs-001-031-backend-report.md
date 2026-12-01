# SevaNest Backend — Worker iOS App Bugs 001–031 Verification & Completion Report

Date: 2026-12-01  
Repository: `C:\Users\ABC\Desktop\Seva Nest` (`main`)

---

## 1. Final Counts

- **Total Bugs Audited**: 31 (`BUG-IOS-WA-001` .. `BUG-IOS-WA-031`)
- **Backend Fixed & Verified (`BACKEND_FIXED_AND_VERIFIED`)**: **11** (`007`, `008`, `009`, `010`, `014`, `016`, `023`, `024`, `028`, `029`, `031`)
- **Already Implemented & Verified (`ALREADY_IMPLEMENTED_AND_VERIFIED`)**: **8** (`003`, `011`, `012`, `015`, `017`, `019`, `022`, `026`)
- **Frontend Only (`FRONTEND_ONLY`)**: **10** (`001`, `004`, `005`, `013`, `018`, `020`, `021`, `025`, `027`, `030`)
- **External Dependency Blocked (`EXTERNAL_DEPENDENCY_BLOCKED`)**: **2** (`002` — `LEGAL_TERMS_URL`/`LEGAL_PRIVACY_URL` unset in env; `006` — `WorkerAddressDto` format validation fixed & verified, but live city/area/pincode geocoding consistency is blocked while `MAPS_PROVIDER=disabled` without Google Maps API credentials)
- **Implemented But Verification Blocked / Backend Incomplete**: **0**

---

## 2. 31-Bug Acceptance Matrix

| Bug ID | Backend Applicability | Endpoint | Source Location | Root Cause | Final Status | Test Name & Result | Remaining Frontend / External Dependency |
|---|---|---|---|---|---|---|---|
| **BUG-IOS-WA-001** | None | N/A | N/A | Static text touch target in mobile UI | `FRONTEND_ONLY` | N/A | Mobile UI touch target |
| **BUG-IOS-WA-002** | Config / Legal | `GET /api/v1/app-config`, `GET /api/v1/legal/current` | `src/modules/meta/meta.controller.ts`, `src/modules/legal/legal.service.ts` | Legal URLs depend on `LEGAL_TERMS_URL` / `LEGAL_PRIVACY_URL` env config | `EXTERNAL_DEPENDENCY_BLOCKED` | `meta.app-config.spec.ts` (PASS) | External legal URLs must be configured in deployment env |
| **BUG-IOS-WA-003** | Photo Upload | `POST /api/v1/workers/me/photo`, `POST /api/v1/workers/me/photo/:photoId/confirm` | `src/modules/worker-photo/worker-photo.controller.ts`, `worker-photo.service.ts` | Backend size, MIME/magic-bytes & ownership checks already enforced | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `public.media.int-spec.ts` (PASS) | Mobile UI crop/fit & confirm modal |
| **BUG-IOS-WA-004** | None | N/A | N/A | Guideline icon in mobile UI | `FRONTEND_ONLY` | N/A | Mobile UI icon |
| **BUG-IOS-WA-005** | Location / Areas | `GET /api/v1/locations/service-area`, `GET /api/v1/service-areas` | `src/modules/availability/availability.controller.ts`, `service-areas.service.ts` | Backend area lookup & post-commit geocoding exist; mobile tap handler broken | `FRONTEND_ONLY` | `service-areas.service.spec.ts` (PASS) | Mobile location picker UI; `MAPS_PROVIDER=google` for live geocoding |
| **BUG-IOS-WA-006** | Validation + Maps | `PATCH /api/v1/workers/me`, `PATCH /api/v1/admin/workers/:workerId` | `src/modules/workers/dto/workers.dto.ts` (`WorkerAddressDto`) | `city` & `area` lacked format checks; live national pincode/city verification requires `MAPS_PROVIDER=google` | `EXTERNAL_DEPENDENCY_BLOCKED` | `workers.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts` (PASS for format checks) | Google Maps API credentials (`MAPS_PROVIDER=google`) for live address consistency |
| **BUG-IOS-WA-007** | Schema + API | `PUT /api/v1/workers/me/categories`, `PATCH /api/v1/workers/me`, `GET /api/v1/workers/me` | `prisma/schema.prisma` (`WorkerSkill.experienceMonths`), `workers.dto.ts`, `workers.service.ts`, `workers.repository.ts` | Only global `experienceMonths` existed; `worker_skills` had no per-service experience | `BACKEND_FIXED_AND_VERIFIED` | `workers.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts`, `modules.workforce.int-spec.ts` (PASS) | Mobile Step 7 per-work UI |
| **BUG-IOS-WA-008** | Schema + API | `PATCH /api/v1/workers/me/availability`, `GET /api/v1/workers/me/availability` | `prisma/schema.prisma` (`WorkerWorkPreference`), `availability.dto.ts`, `availability.service.ts`, `availability.repository.ts`, `search.repository.ts` | `worker_work_preferences` used `worker_id` PK (single row only) | `BACKEND_FIXED_AND_VERIFIED` | `availability.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts`, `availability.api.int-spec.ts` (PASS) | Mobile Step 8 multi-select UI |
| **BUG-IOS-WA-009** | Schema + API | `PATCH /api/v1/workers/me/availability`, `GET /api/v1/workers/me/availability` | `prisma/schema.prisma`, `availability.dto.ts`, `availability.service.ts`, `availability.repository.ts`, `time-windows.ts` | Single global salary/windows; `LIVE_IN` handling & arrangement-specific fields missing | `BACKEND_FIXED_AND_VERIFIED` | `availability.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts`, `availability.api.int-spec.ts` (PASS) | Mobile Step 9 dynamic form per arrangement |
| **BUG-IOS-WA-010** | Verification | `GET /api/v1/workers/me/verification`, `POST /api/v1/workers/me/verification/checks/:checkType/documents` | `src/modules/verification/verification.service.ts`, `verification-eligibility.ts` | `LICENSE` was not marked compulsory for `DRIVER` workers | `BACKEND_FIXED_AND_VERIFIED` | `verification.driver-license.spec.ts`, `worker.ios-bugs.int-spec.ts` (PASS) | Mobile Step 10 dual upload UI |
| **BUG-IOS-WA-011** | Onboarding | `GET /api/v1/workers/me/onboarding`, `PATCH /api/v1/workers/me` | `src/modules/verification/worker-onboarding.controller.ts`, `workers.service.ts` | Partial step updates & resume already supported | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `onboarding.int-spec.ts`, `workers.api.int-spec.ts` (PASS) | Mobile Back button UI |
| **BUG-IOS-WA-012** | Support / Safety | `POST /api/v1/support/tickets`, `POST /api/v1/safety/reports` | `src/modules/support/support.controller.ts`, `src/modules/safety/safety.controller.ts` | Both endpoints & `isSafety` category flag already exist | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `support.api.int-spec.ts`, `support-seed.service.spec.ts` (PASS) | Mobile navigation split |
| **BUG-IOS-WA-013** | None | N/A | N/A | Card icon in mobile UI | `FRONTEND_ONLY` | N/A | Mobile UI icon |
| **BUG-IOS-WA-014** | Support Categories | `GET /api/v1/support/categories` | `src/modules/support/support.controller.ts`, `support.service.ts` | `WORKER_CONDUCT` was returned to `WORKER` callers | `BACKEND_FIXED_AND_VERIFIED` | `safety.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts` (PASS) | None |
| **BUG-IOS-WA-015** | Bookings / Support | `GET /api/v1/workers/me/bookings`, `POST /api/v1/support/tickets` | `src/modules/booking/booking.service.ts`, `src/modules/support/support.service.ts` | Worker bookings & ticket `requireParty` already DB-scoped to `workerId` | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `worker.ios-bugs.int-spec.ts`, `support.api.int-spec.ts` (PASS) | Mobile dropdown "None" item |
| **BUG-IOS-WA-016** | Support Tickets | `POST /api/v1/support/tickets` | `src/modules/support/dto/support.dto.ts` (`CreateTicketDto`), `support-seed.service.ts` | Empty string `bookingId: ""` failed `@IsUUID()`; categories auto-seeded | `BACKEND_FIXED_AND_VERIFIED` | `safety.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts`, `support.api.int-spec.ts` (PASS) | None |
| **BUG-IOS-WA-017** | Profile Update | `PATCH /api/v1/workers/me` | `src/modules/workers/workers.service.ts`, `workers.dto.ts` | Partial updates for `languages` & `expectedSalary` preserve unrelated & arrangement pay | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `worker.ios-bugs.int-spec.ts`, `workers.api.int-spec.ts` (PASS) | Mobile error-popup UI handling |
| **BUG-IOS-WA-018** | None | `GET /api/v1/workers/me/opportunities` | `src/modules/booking/booking.controller.ts` | Button label & screen route in mobile UI | `FRONTEND_ONLY` | `booking.api.int-spec.ts` (PASS) | Mobile button label/route |
| **BUG-IOS-WA-019** | Service Areas | `GET /api/v1/workers/me/availability`, `GET /api/v1/service-areas` | `src/modules/availability/availability.service.ts` | `GET /workers/me/availability` returns selected `areas[]` with matching IDs | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `worker.ios-bugs.int-spec.ts`, `availability.api.int-spec.ts` (PASS) | Mobile pre-selection highlight |
| **BUG-IOS-WA-020** | None | N/A | `src/common/validation/language.ts` | Canonical lowercase codes preserved in DB; display capitalization is UI | `FRONTEND_ONLY` | `language.spec.ts` (PASS) | Mobile display formatting |
| **BUG-IOS-WA-021** | None | `POST /api/v1/support/tickets` | `src/modules/support/support.controller.ts` | Navigation destination in mobile UI | `FRONTEND_ONLY` | N/A | Mobile navigation |
| **BUG-IOS-WA-022** | Photo Retrieval | `GET /api/v1/workers/me/photo`, `GET /api/v1/customers/me/photo` | `src/modules/worker-photo/`, `src/modules/customer-photo/` | Signed URLs, upload, replacement & cache keys already implemented | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `public.media.int-spec.ts`, `customer.gapclosure.int-spec.ts` (PASS) | Mobile image tap/preview UI |
| **BUG-IOS-WA-023** | Worker Profile | `GET /api/v1/workers/me` | `src/modules/workers/dto/workers.dto.ts`, `workers.service.ts` | `WorkerProfileResponse` omitted `email` | `BACKEND_FIXED_AND_VERIFIED` | `workers.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts`, `workers.api.int-spec.ts` (PASS) | Mobile profile detail UI |
| **BUG-IOS-WA-024** | Credentials / Support | `GET /api/v1/workers/me`, `POST /api/v1/support/tickets` | `src/modules/workers/workers.service.ts`, `src/modules/support/support.service.ts` | `GET /workers/me` now returns `name`, `mobile`, `email`; contact changes stay on verified admin/support ticket workflow (no unverified direct credential edit) | `BACKEND_FIXED_AND_VERIFIED` | `worker.ios-bugs.int-spec.ts` (PASS) | Mobile UI to display credentials & open support request |
| **BUG-IOS-WA-025** | None | N/A | N/A | Button removal on mobile Reviews screen | `FRONTEND_ONLY` | N/A | Mobile UI |
| **BUG-IOS-WA-026** | App Config | `GET /api/v1/app-config` | `src/modules/meta/meta.controller.ts` | Backend exposes `worker.minVersion` & `storeUrl`; bundle version/build belong in app | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `meta.app-config.spec.ts` (PASS) | Mobile About page metadata |
| **BUG-IOS-WA-027** | None | N/A | N/A | Close `(X)` button on mobile Safety form | `FRONTEND_ONLY` | N/A | Mobile UI |
| **BUG-IOS-WA-028** | Safety Reports | `POST /api/v1/safety/reports` | `src/modules/safety/safety.service.ts` | Worker reports allowed omitted/blank `note` | `BACKEND_FIXED_AND_VERIFIED` | `safety.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts` (PASS) | Mobile mandatory `*` indicators |
| **BUG-IOS-WA-029** | Safety Reports | `POST /api/v1/safety/reports` | `src/modules/safety/safety.service.ts`, `safety.dto.ts` | Verified `alsoBlock` defaults to `false`; customer blocked only when `alsoBlock === true` | `BACKEND_FIXED_AND_VERIFIED` | `safety.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts` (PASS) | Mobile radio button default state |
| **BUG-IOS-WA-030** | None | N/A | N/A | Cancel button layout on mobile Safety form | `FRONTEND_ONLY` | N/A | Mobile UI |
| **BUG-IOS-WA-031** | Schema + API | `PATCH /api/v1/workers/me/availability`, `GET /api/v1/workers/me/availability` | `prisma/schema.prisma` (`WorkerTimeWindow.categoryId`), `availability.dto.ts`, `availability.service.ts`, `availability.repository.ts`, `search.repository.ts` | `worker_time_windows` lacked `category_id` role scoping & GiST scoped overlap | `BACKEND_FIXED_AND_VERIFIED` | `availability.ios-bugs.spec.ts`, `worker.ios-bugs.int-spec.ts`, `availability.api.int-spec.ts` (PASS) | Mobile Edit Area & Preferences role-timing UI |

---

## 3. Migration & Legacy Data Preservation Evidence

- **Migration**: `prisma/migrations/20261201090000_worker_preferences_experience_arrangements_roles/migration.sql`
- **Fresh DB (`sevanest_ios_fresh_test`)**: All 53 migrations applied cleanly from scratch (`npx prisma migrate deploy` exit 0; `Database schema is up to date!`).
- **Existing Legacy DB (`sevanest_test`)**:
  - Before migration: `workers = 2463`, `skills = 1755`, `prefs = 1700`, `windows = 1942`.
  - After migration (`npx prisma migrate deploy` exit 0): `workers = 2463`, `skills = 1755`, `prefs = 1700`, `windows = 1942` (100% preserved).

---

## 4. Eight Skipped Unit Tests Explanation

All 8 skipped tests in `npm test` are in `src/modules/auth/admin-login-throttle.service.spec.ts` lines 147–218 (`describe('AdminLoginThrottle (real Redis)')`), gated by `process.env.THROTTLE_SPEC_REDIS_URL`. They pre-existed this task and are unrelated to worker iOS bugs. When executed with `THROTTLE_SPEC_REDIS_URL=redis://localhost:6379`, all **13/13** tests in `admin-login-throttle.service.spec.ts` passed.
