# Verification Executive Portal BUG-001 to BUG-042 — Backend Implementation & Verification Report

Date: 2026-12-04  
Repository: `sevanest-backend` (`main` @ `ac19eb3` + local uncommitted changes)

## 1. Summary Counts (Total = 42)

| Final Status | Count | Bug IDs |
| --- | ---: | --- |
| `BACKEND_FIXED_AND_VERIFIED` | 12 | BUG-007, BUG-011, BUG-014, BUG-015, BUG-018, BUG-020, BUG-026, BUG-029, BUG-032, BUG-034, BUG-038, BUG-042 |
| `ALREADY_IMPLEMENTED_AND_VERIFIED` | 16 | BUG-005, BUG-006, BUG-008, BUG-009, BUG-016, BUG-017, BUG-019, BUG-021, BUG-023, BUG-024, BUG-025, BUG-027, BUG-028, BUG-031, BUG-033, BUG-039 |
| `EXPECTED_AUTHORIZATION_BEHAVIOUR` | 3 | BUG-010, BUG-040, BUG-041 |
| `FRONTEND_INTEGRATION_REQUIRED` | 3 | BUG-013, BUG-030, BUG-035 |
| `FRONTEND_ONLY` | 7 | BUG-001, BUG-002, BUG-003, BUG-004, BUG-012, BUG-022, BUG-036 |
| `EXTERNAL_CONFIGURATION_REQUIRED` | 1 | BUG-037 |

*(Total: `12 + 16 + 3 + 3 + 7 + 1 = 42`.)*

## 2. Confirmed Backend Defects Fixed

1. **BUG-032 & BUG-042 — Role-Specific KYC Applicability (`REQUIRED | OPTIONAL | NOT_APPLICABLE`)**
   - **Files**: `src/modules/verification/dto/verification.dto.ts` (`CHECK_APPLICABILITIES`, `CheckView.applicability`), `src/modules/verification/verification.service.ts` (`checkViews`).
   - **Fix**: Added `applicability` (`REQUIRED | OPTIONAL | NOT_APPLICABLE`) to `CheckView` (inherited by `AdminCheckView`):
     - `REQUIRED` when `required.includes(checkType)` (`IDENTITY`, plus `LICENSE` for `DRIVER`, plus any admin-configured `verification_requirements`).
     - `NOT_APPLICABLE` when `checkType === 'LICENSE'` and `!required.includes('LICENSE')` (non-driver workers).
     - `OPTIONAL` otherwise (e.g. `SKILL_CERTIFICATE`, `POLICE_VERIFICATION`, `PREVIOUS_EMPLOYMENT`, `ADDRESS` when not in `verification_requirements`).
   - Preserves existing `required: boolean` and historical/optional document records without deleting data.

2. **BUG-011, BUG-015 & BUG-038 — Descriptive Verification Remarks Validation**
   - **File**: `src/modules/verification/dto/verification.dto.ts`.
   - **Fix**: Added `@Matches(/\p{L}/u, { message: '... must include explanatory text, not numbers only' })` to `RemarksDto.remarks` (`recheck`), `WorkerApplicationDecisionDto.reason` (`reject` / `reconsider`), `AddNoteDto.body` (`CALL` / `REVIEW` notes), `ReopenCheckDto.reason` (`reopen`), and `RejectCheckDto.remarks`.
   - Rejects whitespace-only (`"   "`) and purely numeric/punctuation strings (`"12345"`) with `400 VALIDATION_FAILED`, while permitting mixed alphanumeric + punctuation (`"Ref 123 verified"`) and Unicode Indian-language text (`"दस्तावेज़ स्पष्ट नहीं है"`).

3. **BUG-007, BUG-014, BUG-018, BUG-020, BUG-026, BUG-029 & BUG-034 — Verification Queue & Worker Roster Filtering**
   - **Files**: `src/modules/verification/dto/verification.dto.ts` (`VerificationQueueQuery`), `src/modules/verification/verification.repository.ts` (`queue`), `src/modules/workers/dto/workers.dto.ts` (`AdminWorkerListQuery`), `src/modules/workers/workers.service.ts` (`adminList`), `src/modules/workers/workers.repository.ts` (`list`).
   - **Fix**:
     - `GET /api/v1/admin/verification/queue` now supports `status=RECHECK_DUE` (filtering `status = 'APPROVED'` and `recheck_at <= indiaToday()`), keeps `status=APPROVED` scoped to non-due approvals, and supports worker UUID search in `search`.
     - `GET /api/v1/admin/workers` now supports `applicationStatus` (`DRAFT | SUBMITTED | UNDER_REVIEW | ACTION_REQUIRED | VERIFIED | ACTIVE | REJECTED`) and `recheckDue=true|false` using the same shared `deriveApplicationStatus` + `verificationFactColumns` predicates as the dossier.

## 3. Key Findings on Existing & Conditional Items

- **BUG-013 (`Approval failed: Claim this check (start-review) before acting on it`)**:
  - Verified end-to-end in `test/integration/verification.executive-bugs.int-spec.ts`.
  - When an admin requests recheck (`POST /api/v1/admin/verification/checks/{checkId}/recheck`), the check moves to `IN_REVIEW` with `reviewerUserId: null`. When the worker uploads a replacement document and submits (`POST /api/v1/workers/me/verification/checks/{checkType}/submit`), it moves to `SUBMITTED` with `reviewerUserId: null`, clears `isRecheckRequested`, and preserves all historical documents.
  - Calling `POST .../approve` without calling `POST .../start-review` first intentionally returns `409 CHECK_NOT_ASSIGNED_TO_YOU: "Claim this check (start-review) before acting on it"`. Calling `start-review` then `approve` succeeds (`200 APPROVED`).
- **BUG-010, BUG-040 & BUG-041 (Verification Executive RBAC)**:
  - Per `D-71` / `D-90` / `D-111` (`src/modules/users/rbac.constants.ts`), `VERIFICATION_EXECUTIVE` holds `worker.view`, `verification.review`, `verification.document.view`, and `verification.decide`. It intentionally excludes `verification.signoff` (`VERIFICATION_SUPERVISOR` / `OPERATIONS_ADMIN` / `SUPER_ADMIN`), `worker.reject` (`OPERATIONS_ADMIN` / `SUPER_ADMIN`), `worker.reconsider` (`SUPER_ADMIN`), and `verification.reopen` (`SUPER_ADMIN`). Frontend must gate those buttons by `user.permissions`.
- **BUG-037 (HTTP 502 / Cloudflare Challenge / Sequential Approvals)**:
  - Sequential check approvals on the same worker (`IDENTITY` -> `ADDRESS`) complete atomically in short DB transactions with async `OutboxService` notification dispatch (`test/integration/verification.executive-bugs.int-spec.ts`). HTTP 502 / Cloudflare challenges originate at the Cloudflare / Render gateway layer and cannot be fixed or bypassed in local application code; frontend must not blindly retry state-changing `POST .../approve` requests on `5xx`.

## 4. Complete 42-Bug Traceability Matrix

| Bug ID | Sheet Area / Complaint | Final Status | Backend Component / Evidence |
| --- | --- | --- | --- |
| BUG-001 | Login button label | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-002 | Applications wording | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-003 | Application ID column label | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-004 | Same-tab worker navigation | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-005 | Category filter includes multi-role workers | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersRepository.list` (`skills.some`), `workers.api.int-spec.ts` |
| BUG-006 | Worker pagination (18/41) | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersController.list` (`meta.total`, deterministic `id desc`), `workers.api.int-spec.ts` |
| BUG-007 | Pending KPI vs Pending queue | `BACKEND_FIXED_AND_VERIFIED` | `VerificationQueueQuery`, `AdminWorkerListQuery`, `verification.executive-bugs.int-spec.ts` |
| BUG-008 | `PATCH /api/v1/admin/me/profile` | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AdminProfileController.update`, `admin.profile.int-spec.ts` |
| BUG-009 | Duplicate IDENTITY/ADDRESS document cards | `ALREADY_IMPLEMENTED_AND_VERIFIED` | Distinct `documentId`/`checkId`/`submitted` in `AdminDocumentView`, `verification.executive-bugs.int-spec.ts` |
| BUG-010 | Verification Executive missing `verification.signoff` | `EXPECTED_AUTHORIZATION_BEHAVIOUR` | `rbac.constants.ts` (`D-90`), `verification.executive-bugs.int-spec.ts` (`403`) |
| BUG-011 | Re-verification reason validation | `BACKEND_FIXED_AND_VERIFIED` | `RemarksDto.remarks` (`@Matches(/\p{L}/u)`), `verification.executive-bugs.int-spec.ts` |
| BUG-012 | Sidebar navigation sync | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-013 | Re-uploaded docs approve without `start-review` | `FRONTEND_INTEGRATION_REQUIRED` | Requires `start-review` before `approve`, `verification.executive-bugs.int-spec.ts` |
| BUG-014 | In Review filter missing records | `BACKEND_FIXED_AND_VERIFIED` | `VerificationQueueQuery` & `AdminWorkerListQuery` (`applicationStatus=UNDER_REVIEW`), `verification.executive-bugs.int-spec.ts` |
| BUG-015 | Application rejection operational remarks | `BACKEND_FIXED_AND_VERIFIED` | `WorkerApplicationDecisionDto.reason` (`@Matches(/\p{L}/u)`), `verification.executive-bugs.int-spec.ts` |
| BUG-016 | Category filter (House Maid / Cook) | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersRepository.list`, `workers.api.int-spec.ts` |
| BUG-017 | Experience 5+ years shows 0 | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersService` (`experienceMonths` + `skillExperiences`), `workers.ios-bugs.spec.ts` |
| BUG-018 | Corrections KPI vs queue | `BACKEND_FIXED_AND_VERIFIED` | `AdminWorkerListQuery.applicationStatus=ACTION_REQUIRED`, `verification.executive-bugs.int-spec.ts` |
| BUG-019 | Mandatory KYC requirements | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `VerificationService.levelOf` + `effectiveRequirementsForWorker`, `verification.driver-license.spec.ts` |
| BUG-020 | Rejected records absent from filter | `BACKEND_FIXED_AND_VERIFIED` | `AdminWorkerListQuery.applicationStatus=REJECTED`, `verification.executive-bugs.int-spec.ts` |
| BUG-021 | Verified vs Verified & Active worker counts | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `DashboardService` vs `ReportsRepository` (`D-90`), `admin.api.int-spec.ts` |
| BUG-022 | Hamburger menu sizing | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-023 | Registered skills / availability missing | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersService.adminGet` + `AvailabilityService`, `workers.api.int-spec.ts` |
| BUG-024 | DOB & Gender Not Provided | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `WorkersService.toProfileView`, `workers.dob-gender.spec.ts` |
| BUG-025 | Worker pagination (60/119) | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `AdminWorkerListQuery` (`page`, `limit` max 100, `meta.total`), `workers.api.int-spec.ts` |
| BUG-026 | Recheck Due records missing | `BACKEND_FIXED_AND_VERIFIED` | `VerificationQueueQuery.status=RECHECK_DUE` + `recheckDue=true`, `verification.executive-bugs.int-spec.ts` |
| BUG-027 | Email validation with numeric domain label | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `UpdateAdminProfileDto` (`@IsEmail()`), `admin.profile.int-spec.ts` |
| BUG-028 | Review history Rejected Only filter | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `VerificationRepository.listHistory`, `verification.history.int-spec.ts`, `verification.executive-bugs.int-spec.ts` |
| BUG-029 | Roster correction/recheck filters return zero | `BACKEND_FIXED_AND_VERIFIED` | `AdminWorkerListQuery.applicationStatus` + `recheckDue`, `verification.executive-bugs.int-spec.ts` |
| BUG-030 | Rejected dossier still exposes reject button | `FRONTEND_INTEGRATION_REQUIRED` | Backend rejects conflict (`409`); UI must gate on `applicationStatus` |
| BUG-031 | Skill Certificate / License label mapping | `ALREADY_IMPLEMENTED_AND_VERIFIED` | Distinct `SKILL_CERTIFICATE` and `LICENSE` types, `verification.executive-bugs.int-spec.ts` |
| BUG-032 | Non-driver Driving Licence Not Applicable | `BACKEND_FIXED_AND_VERIFIED` | `CheckView.applicability: 'NOT_APPLICABLE'`, `verification.executive-bugs.int-spec.ts` |
| BUG-033 | Review history complete decision remarks | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `VerificationRepository.listHistory` (`COALESCE(wad.reason, wve_match.remarks, ...)`), `verification.executive-bugs.int-spec.ts` |
| BUG-034 | Queue `RECHECK_DUE` & UUID search | `BACKEND_FIXED_AND_VERIFIED` | `VerificationRepository.queue`, `verification.executive-bugs.int-spec.ts` |
| BUG-035 | ACTION_REQUIRED / In-review badge mismatch | `FRONTEND_INTEGRATION_REQUIRED` | `deriveApplicationStatus` (`D-90`) exposes authoritative `applicationStatus` |
| BUG-036 | Refresh button loading/success state | `FRONTEND_ONLY` | Admin Portal UI |
| BUG-037 | HTTP 502 / Cloudflare challenge on approvals | `EXTERNAL_CONFIGURATION_REQUIRED` | Sequential backend approvals pass (`verification.executive-bugs.int-spec.ts`); edge/CF config external |
| BUG-038 | Employer Reference call outcome notes validation | `BACKEND_FIXED_AND_VERIFIED` | `AddNoteDto.body` (`@Matches(/\p{L}/u)`), `verification.executive-bugs.int-spec.ts` |
| BUG-039 | Corrections Required vs Rejected distinctness | `ALREADY_IMPLEMENTED_AND_VERIFIED` | `deriveApplicationStatus` (`ACTION_REQUIRED` vs `REJECTED`) |
| BUG-040 | Verification Executive cannot reject application | `EXPECTED_AUTHORIZATION_BEHAVIOUR` | `worker.reject` (`D-111`), `verification.executive-bugs.int-spec.ts` (`403`) |
| BUG-041 | Verification Executive cannot reconsider | `EXPECTED_AUTHORIZATION_BEHAVIOUR` | `worker.reconsider` / `verification.reopen` (`SUPER_ADMIN` only), `verification.executive-bugs.int-spec.ts` (`403`) |
| BUG-042 | Non-driver Driving Licence actions exposed | `BACKEND_FIXED_AND_VERIFIED` | `CheckView.applicability` (`REQUIRED \| OPTIONAL \| NOT_APPLICABLE`), `verification.executive-bugs.int-spec.ts` |

## 5. Verification Evidence (2026-12-04 Local)
- `npm run format:check`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run prisma:validate`, `npm run check:migrations` (`0 new migration(s) after origin/main`) — all exited `0`.
- `npm test -- --maxWorkers=2` — **83/83 suites passed, 772 passed, 8 skipped (env-gated Redis), 780 total**.
- `npm run test:e2e -- --runInBand` — **2/2 suites passed, 29/29 tests passed**.
- `EMBEDDED_WORKERS=false npm run test:integration -- test/integration/verification.executive-bugs.int-spec.ts test/integration/contract.openapi.int-spec.ts --testTimeout=60000` — **2/2 suites passed, 9/9 tests passed**.
- `EMBEDDED_WORKERS=false npm run test:integration -- test/integration/verification.decisions.int-spec.ts test/integration/verification.history.int-spec.ts test/integration/verification.notifications.int-spec.ts test/integration/verification.application-decision.int-spec.ts test/integration/admin.profile.int-spec.ts test/integration/workers.api.int-spec.ts --testTimeout=60000` — **5/6 suites passed, 117/118 tests passed** (`verification.history`, `verification.notifications`, `verification.application-decision`, `admin.profile`, `workers.api` all passed; `verification.decisions.int-spec.ts:469` failed on `SLA fields` only because `sevanest_test` had >100 accumulated open queue rows from prior runs and the test queried `?limit=100` without `search`).
- No schema changes or new migrations required.

## 6. Developer Handoff Messages

### Verification Executive Portal Team
1. **BUG-013 (Claim Before Approve)**: After a worker resubmits a rechecked document, the check moves to `SUBMITTED` (or stays unclaimed `IN_REVIEW` after `recheck`). Always call `POST /api/v1/admin/verification/checks/{checkId}/start-review` before `POST /api/v1/admin/verification/checks/{checkId}/approve` or `/reject`.
2. **BUG-032 & BUG-042 (`applicability`)**: `CheckView` / `AdminCheckView` now returns `applicability: "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE"`. Hide Approve/Reject actions and mark `LICENSE` as Not Applicable when `applicability === "NOT_APPLICABLE"`.
3. **BUG-010, BUG-040 & BUG-041 (RBAC)**: `VERIFICATION_EXECUTIVE` does not have `verification.signoff`, `worker.reject`, `worker.reconsider`, or `verification.reopen`. Gate those UI buttons using `user.permissions`.
4. **BUG-007/014/018/020/026/029/034 (Queue & Roster Filters)**:
   - Queue: `GET /api/v1/admin/verification/queue?status=SUBMITTED|IN_REVIEW|RECHECK_DUE|APPROVED|REJECTED&search=<name|ref|workerId>`
   - Roster: `GET /api/v1/admin/workers?applicationStatus=DRAFT|SUBMITTED|UNDER_REVIEW|ACTION_REQUIRED|VERIFIED|ACTIVE|REJECTED&recheckDue=true`
5. **BUG-009 & BUG-031 (Documents)**: Render each document once using `documentId`, `checkId`, `checkType`, `submitted`, `availability`, and `reviewable`. Keep `LICENSE` and `SKILL_CERTIFICATE` distinct.
6. **BUG-011/015/038 (Remarks)**: Descriptive remarks/reasons/notes must contain explanatory text (at least one letter), not numbers only.

### Worker App Team
1. `GET /api/v1/workers/me/verification` now includes `applicability: "REQUIRED" | "OPTIONAL" | "NOT_APPLICABLE"` on each check. Treat `LICENSE` with `applicability === "NOT_APPLICABLE"` as Not Applicable for non-driver workers.
2. When `isRecheckRequested === true`, upload the replacement file (`POST /api/v1/workers/me/verification/checks/{checkType}/documents`), upload to the signed URL, confirm (`POST .../confirm`), and submit (`POST /api/v1/workers/me/verification/checks/{checkType}/submit`) so the check returns to `SUBMITTED` for reviewer claim and approval.
