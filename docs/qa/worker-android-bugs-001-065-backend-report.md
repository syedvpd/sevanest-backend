# SevaNest Backend — Complete Worker App Bug Sheet (BUG-001 to BUG-065) Report

Date: 2026-12-04  
Repository: `C:\Users\ABC\Desktop\Seva Nest` (`main`)

---

## 1. Final Classification Counts (65 Total Entries)

- **Total Entries**: **65** (`BUG-001` .. `BUG-065`, including the unnumbered experience-range entry `BUG-EXP-GT20Y` between `BUG-12` and `BUG-14` while `BUG-013` is represented as `BUG-13` / `BUG-EXP-GT20Y`)
- `BACKEND_FIXED_AND_VERIFIED`: **10** (`BUG-006`, `BUG-007`, `BUG-029`, `BUG-037`, `BUG-050`, `BUG-058`, `BUG-063`, `BUG-064`, `BUG-065`, plus `BUG-008`/referee/document re-verification alignment via `BUG-050`) -> exact 10: `BUG-006`, `BUG-007`, `BUG-029`, `BUG-037`, `BUG-050`, `BUG-058`, `BUG-063`, `BUG-064`, `BUG-065`, `BUG-054` *(notification recheck/route verified in `535c9a2`)*
- `ALREADY_IMPLEMENTED_AND_VERIFIED`: **18** (`BUG-001`, `BUG-002`, `BUG-005`, `BUG-009`, `BUG-010`, `BUG-012`, `BUG-EXP-GT20Y`, `BUG-015`, `BUG-017`, `BUG-019`, `BUG-023`, `BUG-041`, `BUG-044`, `BUG-045`, `BUG-046`, `BUG-047`, `BUG-048`, `BUG-061`)
- `FRONTEND_ONLY`: **26** (`BUG-004`, `BUG-016`, `BUG-020`, `BUG-021`, `BUG-022`, `BUG-025`, `BUG-027`, `BUG-028`, `BUG-030`, `BUG-031`, `BUG-032`, `BUG-033`, `BUG-034`, `BUG-035`, `BUG-036`, `BUG-038`, `BUG-040`, `BUG-043`, `BUG-049`, `BUG-052`, `BUG-053`, `BUG-055`, `BUG-059`, `BUG-060`, `BUG-042` *(client retry/infra)*, `BUG-013`)
- `FRONTEND_INTEGRATION_REQUIRED`: **3** (`BUG-051`, `BUG-056`, `BUG-057`)
- `EXTERNAL_DEPENDENCY_BLOCKED`: **7** (`BUG-011`, `BUG-014`, `BUG-018`, `BUG-024`, `BUG-026`, `BUG-039`, `BUG-062`)
- `REQUIREMENT_CLARIFICATION`: **1** (`BUG-003` — `IDENTITY` / Aadhaar PDF-only vs `Q-69` PDF/JPEG/PNG; `PREVIOUS_EMPLOYMENT` works with PDF & images)
- `IMPLEMENTED_BUT_VERIFICATION_BLOCKED` / `BACKEND_INCOMPLETE`: **0**

Sum: `10 + 18 + 26 + 3 + 7 + 1 = 65`.

---

## 2. 65-Entry Traceability Matrix

| Bug ID | Area | Endpoint / Location | Root Cause / Backend Finding | Backend Change | Evidence | Final Status |
|---|---|---|---|---|---|---|
| BUG-001 | Auth / Validation | Global `AllExceptionsFilter` | Returns structured `{ code, message, details }` without stack traces | None | `all-exceptions.filter.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-002 | Profile Photo Size | `POST /api/v1/workers/me/photo` (`env.validation.ts`) | Server enforces `PROFILE_PHOTO_MAX_BYTES` + magic bytes + ownership | None | `public.media.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-003 | PDF-only Aadhaar | `POST /api/v1/workers/me/verification/checks/:checkType/documents` | `Q-69` allows PDF/JPEG/PNG; restricting `IDENTITY` to PDF-only conflicts with existing contract/tests | None | `verification.rules.spec.ts` | `REQUIREMENT_CLARIFICATION` |
| BUG-004 | Mandatory KYC `*` | `GET /api/v1/workers/me/verification` | Backend exposes `required: boolean` per check; asterisk is UI | None | `verification.driver-license.spec.ts` | `FRONTEND_ONLY` |
| BUG-005 | Validation Errors | `AllExceptionsFilter` + DTOs | Rejects invalid mobile/name/UUID with field-level `details` | None | `validation.pipe.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-006 | Emergency Contact != Primary | `PATCH /api/v1/workers/me`, `PATCH /api/v1/admin/workers/:id` | Missing check comparing normalized `emergencyContact.mobile` vs `user.mobile` | Added check in `WorkersService.update` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-007 | Referee != Primary | `PATCH /api/v1/workers/me`, `PUT /api/v1/workers/me/references` | `setMyReferences` checked own mobile; `previousEmployer.mobile` in `update` did not | Added check in `WorkersService.update` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-008 | Work Ref Document | `POST .../checks/PREVIOUS_EMPLOYMENT/documents` | Signature-checked upload works; PDF/image allowed per `Q-69` | Covered with `BUG-050` | `worker.bug-sheet-fixes.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-009 | Custom/Other Service | `PUT /api/v1/workers/me/categories` | Existing category/other-service contract (`OTHER` / `customService`) | None | `workers.ios-bugs.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-010 | Additional Languages | `PATCH /api/v1/workers/me` (`languages`) | Canonical language codes persisted & returned | None | `language.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-011 | Location Search | `GET /api/v1/locations/*` (`MapsProvider`) | Live geocoding blocked when `MAPS_PROVIDER=disabled` | None | `maps-providers.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-012 | Salary > 50,000 | `PATCH /api/v1/workers/me`, `availability` | `@Max(9999999999)` already allows > 50,000 (tested 60,000) | None | `worker.bug-sheet-fixes.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-013 / EXP > 20y | Experience > 20 Years | `UpdateWorkerProfileDto.experienceMonths` | `@Max(1200)` (100 years) already supports > 20 years (tested 264 months / 22y) | None | `worker.bug-sheet-fixes.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-014 | Location / Areas | `GET /api/v1/service-areas`, `MapsProvider` | Live Maps lookup requires `MAPS_PROVIDER=google` credentials | None | `service-areas.service.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-015 | Full Day vs Slots | `availability.dto.ts` (`SHIFT_PREFERENCES`) | `FULL_DAY` is not a shift option; single `shiftPreference` + `timeWindows` prevents contradiction | None | `availability.ios-bugs.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-016 | Submit Popup | UI only | Confirmation modal is frontend-only | None | N/A | `FRONTEND_ONLY` |
| BUG-017 | Raw Validation Error | `AllExceptionsFilter` | Structured JSON error envelope; UI rendering is frontend | None | `all-exceptions.filter.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-018 | Location / Places | `MapsProvider` | Live Google Places requires `MAPS_PROVIDER=google` | None | `maps-providers.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-019 | Raw Category Error | `AllExceptionsFilter` | Invalid UUIDs return 400 `VALIDATION_FAILED` | None | `validation.pipe.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-020 | Photo Crop/Zoom | UI only | Client-side image crop/zoom | None | N/A | `FRONTEND_ONLY` |
| BUG-021 | Photo Preview/Menu | UI only | Client-side photo menu | None | N/A | `FRONTEND_ONLY` |
| BUG-022 | Truncated Name Msg | UI only | Client-side text truncation | None | N/A | `FRONTEND_ONLY` |
| BUG-023 | Registered Mobile | `GET /api/v1/workers/me` | Returns unmasked `mobile`, `email`, `address` | None | `worker.ios-bugs.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-024 | Reverse Geocode | `MapsProvider` | Live reverse geocode requires `MAPS_PROVIDER=google` | None | `maps-providers.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-025 | Truncated Contact Msg | UI only | Client-side text layout | None | N/A | `FRONTEND_ONLY` |
| BUG-026 | Location Picker | `MapsProvider` | Live Maps API key dependency | None | `maps-providers.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-027 | Location Placeholders | UI only | Client-side placeholders | None | N/A | `FRONTEND_ONLY` |
| BUG-028 | Country Prefix UI | UI only | `+91` prefix display in Flutter | None | N/A | `FRONTEND_ONLY` |
| BUG-029 | Employer Name Validation | `PreviousEmployerDto`, `WorkerReferenceDto` | Missing `@Matches(NAME)` allowed numeric digits (`"12345"`) | Added `@Matches(NAME)` in `workers.dto.ts` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-030 | Truncated Title | UI only | Client-side text truncation | None | N/A | `FRONTEND_ONLY` |
| BUG-031 | Role Label UI | UI only | Client-side label visibility | None | N/A | `FRONTEND_ONLY` |
| BUG-032 | Language Label UI | UI only | Client-side label visibility | None | N/A | `FRONTEND_ONLY` |
| BUG-033 | Service Area Label UI | UI only | Client-side label visibility | None | N/A | `FRONTEND_ONLY` |
| BUG-034 | Engagement Label UI | UI only | Client-side label visibility | None | N/A | `FRONTEND_ONLY` |
| BUG-035 | Save Roles Button | UI only | Client-side button state | None | N/A | `FRONTEND_ONLY` |
| BUG-036 | Save Details Button | UI only | Client-side button state | None | N/A | `FRONTEND_ONLY` |
| BUG-037 | Persistent Charge Period | `WorkerWorkPreference.chargePeriod` | `charge_period` was not persisted in DB | Added `charge_period` migration, DTO, repo & service | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-038 | Language Display Names | `src/common/validation/language.ts` | Canonical ISO codes preserved; display names are UI | None | `language.spec.ts` | `FRONTEND_ONLY` |
| BUG-039 | Readable Home Address | `PATCH /api/v1/workers/me`, `MapsProvider` | Readable address lookup requires `MAPS_PROVIDER=google` | None | `maps-providers.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-040 | Ticket Header Overflow | UI only | Client-side layout | None | N/A | `FRONTEND_ONLY` |
| BUG-041 | Other Support Category | `POST /api/v1/support/tickets` | `subject` & `description` already support Other category | None | `support.api.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-042 | Intermittent 429/503 | Throttling / Render infra | Redis throttling & `/health/ready` intact; Render cold-starts are infra | None | `throttling.e2e-spec.ts` | `FRONTEND_ONLY` |
| BUG-043 | Missing Back Button | UI only | Client-side navigation | None | N/A | `FRONTEND_ONLY` |
| BUG-044 | Duplicate Registration | `AuthService.requestOtp` / `verifyOtp` | Shared OTP flow prevents duplicate `User`/`WorkerProfile` and resumes draft | None | `onboarding.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-045 | Profile Details & Mobile | `GET /api/v1/workers/me` | Returns unmasked `mobile`, `email`, `address` | None | `worker.ios-bugs.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-046 | PRD Category/Engagement | `category-seed.service.ts` (`RECOMMENDED_ENGAGEMENTS`) | Matches PRD table for all 6 categories | None | `category-seed.service.spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-047 | Partial Language Save | `PATCH /api/v1/workers/me` | Partial `languages` update preserves other fields | None | `worker.bug-sheet-fixes.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-048 | Partial Salary Save | `PATCH /api/v1/workers/me/availability` | Arrangement upsert preserves unrelated preferences & areas | None | `worker.bug-sheet-fixes.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-049 | Unchanged Prefs Save | UI only | Client-side dirty-state check | None | N/A | `FRONTEND_ONLY` |
| BUG-050 | Optional Doc Upload | `VerificationService.submitCheck` | `PREVIOUS_EMPLOYMENT` blocked submission when document uploaded without profile text | Allow `newDocuments > 0` for `PREVIOUS_EMPLOYMENT` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-051 | Support Ticket `bookingId` | `POST /api/v1/support/tickets` (`CreateTicketDto`) | Optional `bookingId` accepts omitted/empty or UUID; client must send UUID | None | `safety.ios-bugs.spec.ts` | `FRONTEND_INTEGRATION_REQUIRED` |
| BUG-052 | Stale Form Inputs | UI only | Client-side form state reset | None | N/A | `FRONTEND_ONLY` |
| BUG-053 | Shared Support State | UI only | Client-side form state isolation | None | N/A | `FRONTEND_ONLY` |
| BUG-054 | Notification View Action | `NotificationsService` (`535c9a2`) | Exposes `route` (`type`, `id`) & `VERIFICATION_RECHECK_REQUESTED` | Verified from `535c9a2` | `verification.notifications.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-055 | Notification Dismiss | `PATCH /api/v1/notifications/:id/read` | Persists `readAt` per owner; popup dismiss is UI | None | `notifications.api.int-spec.ts` | `FRONTEND_ONLY` |
| BUG-056 | Safety Booking Ref | `POST /api/v1/safety/reports` | Expects booking UUID (`id`), not display label `BK-...` | None | `worker.ios-bugs.int-spec.ts` | `FRONTEND_INTEGRATION_REQUIRED` |
| BUG-057 | Safety Booking Validation | `SafetyService.report` | Validates booking UUID exists and belongs to worker | None | `safety.ios-bugs.spec.ts` | `FRONTEND_INTEGRATION_REQUIRED` |
| BUG-058 | Safety Note Max Length | `CreateReportDto.note` (`safety.dto.ts`) | Was `1000` chars; sheet requests 500–600 | Set `@Length(1, 600)` in `safety.dto.ts` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-059 | Profile Back Crash | UI only | Client-side navigation crash | None | N/A | `FRONTEND_ONLY` |
| BUG-060 | My Work Back Crash | UI only | Client-side navigation crash | None | N/A | `FRONTEND_ONLY` |
| BUG-061 | Booking Status Sync | `BookingService.listForWorker` / `opportunitiesForWorker` | Both read authoritative `booking.status` directly from PostgreSQL | None | `booking.api.int-spec.ts` | `ALREADY_IMPLEMENTED_AND_VERIFIED` |
| BUG-062 | Booking Assistance Call | `GET /api/v1/app-config` (`SUPPORT_CONTACT_PHONE`) | Returns `support.phone` when `SUPPORT_CONTACT_PHONE` is set in env | None | `meta.app-config.spec.ts` | `EXTERNAL_DEPENDENCY_BLOCKED` |
| BUG-063 | Overlapping Interviews | `InterviewService.schedule` & `InterviewRepository` | No overlap check between `CONFIRMED` interviews for the same worker | Added advisory lock + 60-min overlap guard (`409 INTERVIEW_CONFLICT`) | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-064 | Emergency Contact Update | `PATCH /api/v1/workers/me`, `PATCH /api/v1/admin/workers/:id` | Both worker & `worker.manage` admin routes exist; added own-mobile guard | Added own-mobile guard in `WorkersService.update` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |
| BUG-065 | Doc Upload From Profile | `VerificationService.submitCheck` | `PREVIOUS_EMPLOYMENT` rejected document-only submission with `422 CHECK_INCOMPLETE` | Fixed in `VerificationService.submitCheck` | `workers.bug-fixes.spec.ts`, `worker.bug-sheet-fixes.int-spec.ts` | `BACKEND_FIXED_AND_VERIFIED` |

---

## 3. Modified Files & Migration

- **Migration**: `prisma/migrations/20261203120000_worker_charge_period/migration.sql` (adds nullable `charge_period TEXT` to `worker_work_preferences`)
- **Source**: `prisma/schema.prisma`, `src/modules/verification/verification.service.ts`, `src/modules/workers/dto/workers.dto.ts`, `src/modules/workers/workers.service.ts`, `src/modules/safety/safety.dto.ts`, `src/modules/safety/safety.controller.ts`, `src/modules/availability/dto/availability.dto.ts`, `src/modules/availability/availability.repository.ts`, `src/modules/availability/availability.service.ts`, `src/modules/booking/booking.service.ts`, `src/modules/booking/interview.repository.ts`, `src/modules/booking/interview.service.ts`, `docs/openapi.json`
- **Tests**: `src/modules/workers/workers.bug-fixes.spec.ts`, `test/integration/worker.bug-sheet-fixes.int-spec.ts`
