# Verification notifications and re-verification uploads

Date: 2026-12-03. Status: implemented and verified locally; the user authorized committing on main. Automatic approval review rejected push because separate push authorization was not explicit; publication remains blocked. This report captures the pre-publication evidence; final Git/Render results are reported separately. The earlier BUG-14 worker rejection/reconsideration release is separate: commit `29de401` was pushed, GitHub CI run 118 succeeded, and both routes appeared in Render OpenAPI at `2026-12-03T05:53:42.8850167Z` (11:23 IST). No real applicant was changed during that verification.

## 1. Incorrect document notifications

FACT: before editing backend source, HTTP regression tests submitted EMERGENCY_CONTACT and PREVIOUS_EMPLOYMENT with zero documents. Both persisted `DOCUMENTS_SUBMITTED`, where the expected event was `CHECK_SUBMITTED`.

Root cause: `VerificationService.submitCheck` emitted `DOCUMENTS_SUBMITTED` unconditionally after any successful check submission. The check-specific evidence validation correctly accepted non-document checks, but event generation never checked whether new documents existed.

Correction:

- Count newly confirmed, unsubmitted, non-purged documents under the check's transaction/row lock. Only these can be stamped as submitted.
- If that count is positive, emit `DOCUMENTS_SUBMITTED`; otherwise emit `CHECK_SUBMITTED`. Registration, check creation, requesting an upload slot, confirming a file, and requesting re-verification do not emit document-submission events by themselves.
- Preserve genuine document notifications for IDENTITY, ADDRESS, POLICE_VERIFICATION, LICENSE and SKILL_CERTIFICATE. PREVIOUS_EMPLOYMENT uses the actual submitted evidence: no documents -> CHECK_SUBMITTED; newly confirmed documents -> DOCUMENTS_SUBMITTED.
- Document resubmission retains the DOCUMENTS_SUBMITTED classification and carries `submissionType: RESUBMISSION`. Staff see "Updated verification documents submitted" / "Updated documents were submitted for <checkType> verification." Initial submission uses `submissionType: INITIAL`.
- Existing duplicate-submit no-op behavior is preserved. Staff recipients remain Super Admin and Verification Executive; unrelated role mappings are unchanged. The new CHECK_SUBMITTED starter template is IN_APP only and is installed by the existing default-template initialization path.

## 2. Duplicate recheck reminders, content and routing

FACT: two different outbox rows representing the same worker/check/cycle/recipients produced two inbox notification rows before the fix. The scheduler already had `FOR UPDATE ... SKIP LOCKED` and a per-due-date marker; no scheduler double-claim was reproduced. The precise live records reported 127 ms apart were not independently inspected, so their specific origin remains UNKNOWN.

Root cause of the reproduced replay defect: `NotificationsService.expand` used `${outboxId}:${recipientId}:${channel}` as identity. Different outbox IDs for one logical verification event bypassed the existing unique `notifications.dedupe_key` constraint. Reminder parameters also contained only checkType, so there was no worker route or staff-specific audience context.

Correction:

- Scheduler payloads include `workerId`, `checkId` and `recheckCycle` (due date + approval timestamp). A new approval clears the existing reminder marker so a later cycle with the same due date is not suppressed.
- Canonical reminder key: worker + check + cycle + recipient + delivery channel. The existing unique constraint and `ON CONFLICT DO NOTHING` collapse duplicate outbox records, preserve read state, and retain normal separate delivery channels. Other event identities remain unchanged.
- Both producer locking and downstream deduplication are exercised. A new check, recipient, worker or approval cycle remains distinct.
- RECHECK_DUE remains the event code. At expansion, audience is derived from the stored recipient account type. Admins retain IN_APP-only delivery and see "Worker verification re-check due" / "A worker's <checkType> verification is due for a re-check." Worker-facing template text remains unchanged.
- CHECK_SUBMITTED, DOCUMENTS_SUBMITTED and identified RECHECK_DUE reminders route to `{type: "verification", id: workerId}`.
- Historical notifications are not deleted. Legacy queued reminders without worker/check/cycle identifiers keep their old outbox-based identity; no identity is fabricated for them.

## 3. Explicit re-verification upload workflow

FACT: after `POST /admin/verification/checks/{checkId}/recheck`, the replacement upload request returned HTTP 409 before the fix. A worker submit attempt with no replacement document also incorrectly returned a no-op 200.

Root cause: recheck deliberately transitioned APPROVED -> IN_REVIEW, cleared the reviewer, and appended an immutable event. Upload/confirmation allowed only NOT_SUBMITTED, REJECTED or expired approval; submit treated all IN_REVIEW checks as no-ops. These guards did not distinguish an explicit recheck request from an ordinary review.

Correction: an unclaimed IN_REVIEW check is editable only when its latest immutable transition is the explicit APPROVED -> IN_REVIEW recheck event. Upload and confirmation validate this under the existing check lock. A claimed ordinary review, a claimed recheck review, and a current APPROVED check remain protected by 409 CHECK_NOT_EDITABLE.

Supported flow:

1. Admin calls recheck with existing `{remarks}` payload; status remains IN_REVIEW. This does not generate a document-submission notification.
2. While the recheck is unclaimed, the worker requests an upload URL, uploads the replacement bytes and confirms the document. These steps alone do not claim documents were submitted.
3. Worker submits the check. A document-backed check without a newly confirmed document returns 422 CHECK_INCOMPLETE. A successful submission transitions to SUBMITTED, preserves original documents/history and emits one appropriate submission event.
4. Staff claim and review the resubmitted check through the existing review workflow. Repeating the worker submission creates no duplicate event.

No new database field, permission, state enum, migration or API response shape was needed.

## 4. Modified endpoints and contract

All runtime paths have `/api/v1` prefix. Existing request payloads and response schemas are retained.

| Endpoint | Resulting behavior |
| --- | --- |
| POST `/workers/me/verification/checks/{checkType}/submit` | Classifies actual new evidence, handles explicit unclaimed recheck resubmission, suppresses repeats |
| POST `/workers/me/verification/checks/{checkType}/documents` | Allows an explicit unclaimed recheck; protects ordinary/claimed reviews and current approvals |
| POST `/workers/me/verification/documents/{documentId}/confirm` | Applies the same editability guard before persisting confirmation |
| POST `/admin/verification/checks/{checkId}/recheck` | Existing transition/history identifies the replacement-upload request; no false submission notification |
| GET `/notifications` | Correct admin reminder / updated-document copy and worker verification route; ownership, pagination and read/unread contract retained |
| GET `/admin/notification-events` | Includes CHECK_SUBMITTED and the additive evidence/cycle parameter catalogue |

OpenAPI descriptions were refreshed from the local API for the three verification action paths. Diff review caught a Jest Swagger metadata export that omitted checkType parameters; those incidental removals were corrected. Final contract comparison preserves all existing paths, parameters and schemas, with only the intended descriptions changed.

## 5. Regression evidence and limitations

- Before source changes: focused HTTP run **5 failed, 8 skipped, 13 total**. It observed both false submission classifications, duplicate inbox creation, missing reminder worker identity, and the no-op recheck submission. A separate replacement-upload reproduction returned **409 instead of 201** (**1 failed, 12 skipped**).
- Final new HTTP suite `verification.notifications.int-spec.ts`: **14/14 passed** (real PostgreSQL/Redis, memory storage/SMS). Covers registration/creation/confirmation, non-document checks, all five document-backed types, optional previous-employment documents, explicit recheck/re-upload/resubmit, protection of claimed review and late confirmation, original document preservation, recipient roles, duplicate replay, new cycles, navigation, ownership and read/unread behavior.
- Focused notification unit run: **3/3 suites, 45/45 passed** (`verification-notifications.spec.ts`, `admin-notifications.spec.ts`, `route-for.spec.ts`).
- Full `npm test -- --maxWorkers=2`: **82/82 suites, 766 passed, 8 skipped, 774 total**, exit 0.
- `npm run test:e2e -- --runInBand`: **2/2 suites, 29/29 passed**, exit 0.
- Initial seven-suite integration run: **5 suites passed, 2 failed; 97 passed, 8 failed, 105 total**. My first new fixture seeded unrelated starter templates into the shared test database; local embedded background workers also competed with manually controlled delivery/claim tests. This produced seven failures in notifications.api and one in verification.decisions. I corrected only the new fixture to own/restore its three required templates, selected real fixture role recipients, and reran with a clean dedicated database and embedded workers disabled (matching CI). Existing assertions and backend behavior were not deleted to silence those failures.
- Clean retry: **3/3 suites, 43/43 passed** (`notifications.api`, `verification.decisions`, `verification.notifications`). The original seven-suite group was not rerun as a whole. The final 14-case suite was also run separately while exporting the OpenAPI descriptions: **14/14 passed**.
- Typecheck, lint and build were observed successful. Changed-file Prettier check passed. Repository-wide format:check **failed only on an unrelated concurrent whitespace edit in `src/modules/availability/availability.service.ts`**; that file was left untouched and outside this correction.
- `git diff --check` passed. All local test data was confined to disposable `_ci` databases. No database reset, hosted migration, production applicant mutation or real provider send was performed for this notification task.

NOT verified: full repository integration suite for this notification change, real Worker App/Admin Portal device flow, real SMS/FCM/storage provider delivery, the particular historical duplicate records, or deployment of this notification correction. Earlier BUG-14 CI/deployment evidence does not verify these subsequent local changes.
