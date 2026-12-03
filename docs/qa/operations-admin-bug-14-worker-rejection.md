# Operations Admin BUG-14: worker rejection contract

Date: 2026-12-03. Decision: D-111 (user delegated selection after the missing business and permission rules were surfaced). Release status: **local code verified; authorized development database migrations applied; Render application code NOT deployed**. Prepared for the user-requested commit on `main`.

## 1. Render deployment check

FACT: a successful direct GET of `https://sevanest-backend.onrender.com/docs/openapi.json` at `2026-12-03T04:29:50.7372068Z` advertised check rejection and check reopening, but contained **no worker-level reject or reconsider path**. The same routes were absent from local HEAD `f43647e`. The public contract was fetched with `curl.exe --silent --show-error --fail --max-time 30` and parsed as JSON; an earlier sandbox DNS lookup and web-tool fetch failed, and the subsequent direct network fetch succeeded.

Final recheck at `2026-12-03T05:01:25.0703574Z` (10:31 IST): worker reject/reconsider still absent; check reject/reopen present. Database migration alone does not publish API routes.

NOT verified: Render's deployed commit SHA or an authenticated worker rejection request. The reported worker's database state was not independently inspected or changed. Absence from OpenAPI establishes the advertised contract, not the outcome of an authenticated request to an undocumented route. The frontend-reported identifier GAP-KYC-15 was not found in the pre-existing backend documents.

## 2. Root cause and applicants with no checks

Reported symptom: worker rejection fails when there are no initialized verification checks.

FACT: before the change, a direct local service probe with a submitted worker and an empty repository check list returned `applicationStatus: SUBMITTED`, seven placeholder checks, and **zero usable check IDs**. There was no `rejectWorker` service method. Calling check rejection with a non-existent check ID returned HTTP 404 `CHECK_NOT_FOUND`. This is a local reproduction with repository doubles, not a reproduction using the reported live worker.

Code path: `VerificationService.adminGetWorker` -> `adminView` -> `checkViews` renders all check types; uninitialized rows receive `checkId: ''`. `reject` -> `transition` requires an existing, claimed `IN_REVIEW` check. `GET` does not initialize checks. Consequently a frontend may describe the check list as empty after filtering placeholders, even though the raw backend array has seven entries.

D-111 correction: application rejection has its own persisted marker and reason. It accepts zero initialized checks and does not manufacture documents, evidence, check IDs or check decisions. Existing check-level behavior is preserved.

## 3. New worker-level request and response

Runtime URL: `POST /api/v1/admin/workers/{workerId}/reject`.

Authorization: admin bearer token and `worker.reject`. Default roles: Operations Admin and Super Admin. This is an explicit application-management addition recorded in D-111; it does not grant Operations Admin `verification.review`, `verification.decide`, or document access under D-71. The service enforces permission as well as the controller guard. Its compact response does not expose the KYC dossier to Operations Admin.

```json
{ "reason": "Application information could not be confirmed" }
```

`reason` is required, trimmed, and 1-1000 characters. It is visible to the worker. A worker-level `reasonCode` is not required; the existing document-specific code list remains check-level.

HTTP 200 response (`WorkerApplicationDecisionResponse`):

```json
{
  "workerId": "<worker UUID>",
  "applicationStatus": "REJECTED",
  "applicationRejection": {
    "rejectedAt": "<ISO-8601 timestamp>",
    "reason": "Application information could not be confirmed"
  }
}
```

The worker verification response and admin dossier gain the additive `applicationRejection` field (object or null). Their `applicationStatus`, the admin worker list, and matching eligibility reflect the application rejection. `level` remains the existing check-verification result; it is not rewritten as a different enum. Worker verification uploads/submission, verification sign-off, activation, and the onboarding job-eligibility flag cannot bypass an application rejection.

| Condition | Result |
| --- | --- |
| Missing/invalid token | 401 |
| Missing permission / wrong account type | 403 |
| Malformed UUID or missing/blank/oversized reason | 400 |
| Unknown worker | 404 `WORKER_NOT_FOUND` |
| Draft profile | 422 `PROFILE_NOT_SUBMITTED` |
| Signed-off or activated worker | 409 `APPLICATION_NOT_PENDING`; existing account/blacklist workflow remains available |
| Existing terminal check rejection | 422 `CHECK_DISQUALIFIED` |
| Identical repeat application rejection | 200, same decision, no duplicate audit/history/notification |
| Different reason while already application-rejected | 409 `APPLICATION_ALREADY_REJECTED` |

Existing check rejection remains `POST /api/v1/admin/verification/checks/{checkId}/reject`, body `{ "reasonCode": "OTHER", "remarks": "Explanation" }`, permission `verification.decide`, HTTP 200 `AdminWorkerVerificationResponse`. It requires `IN_REVIEW` and the claiming reviewer or `verification.reassign` holder. `remarks` is mandatory for OTHER, optional otherwise, trimmed 1-1000 characters when supplied. Ordinary check rejection derives `ACTION_REQUIRED`; the approved terminal codes derive application `REJECTED`. Other codes: BLURRY_IMAGE, DOCUMENT_EXPIRED, NAME_MISMATCH, INCOMPLETE_DOCUMENT, INVALID_DOCUMENT_TYPE, UNVERIFIABLE_REFERENCE, SUSPECTED_TAMPERING, CRIMINAL_RECORD_DISQUALIFIED. The last two are terminal. Rejecting an unclaimed `SUBMITTED` check returns 409 `INVALID_TRANSITION`; a missing check returns 404 `CHECK_NOT_FOUND`.

## 4. Atomicity

The new worker rejection locks the worker profile and writes the application marker, append-only decision record, audit record and notification outbox event in one PostgreSQL transaction. It **does not loop through check rejection requests**. Concurrent identical retries yield one persisted decision and one queued notification. The integration tests inject an outbox failure after the other writes and assert that the profile, decision and audit writes roll back.

Existing individual check rejection requests are each transactional, but **several HTTP requests are not a single transaction**. A frontend rejecting multiple checks can partially succeed, including when requests are sent concurrently. There is no rollback of earlier successful requests when a later one fails. Notification enqueue participates in the transaction; actual message delivery occurs afterward and is not a synchronous guarantee.

## 5. Reconsideration

New local contract: `POST /api/v1/admin/workers/{workerId}/reconsider`, same `{ "reason": "Applicant provided clarification" }` DTO and compact response. Requires Super Admin role **and** Super-Admin-only `worker.reconsider` permission. It clears only the application rejection and preserves all check/document/history data and account restrictions. The resulting `applicationStatus` is derived from current check facts (for example `SUBMITTED` with zero checks, `UNDER_REVIEW` with a submitted check, or `ACTION_REQUIRED` with an ordinary rejected check); `applicationRejection` is null.

No active application rejection: 409 `APPLICATION_NOT_REJECTED`. A terminally rejected check: 422 `CHECK_DISQUALIFIED`. A repeated successful reconsideration therefore answers 409, without adding a second decision.

The live advertised contract already includes **check-level** `POST /api/v1/admin/verification/checks/{checkId}/reopen` with `{ "reason": "Explanation" }` (trimmed 1-500 characters), permission `verification.reopen`, Super Admin only. It moves a non-terminal `REJECTED` check to `SUBMITTED`, returns HTTP 200 `AdminWorkerVerificationResponse`, and preserves documents/history. Terminal check rejection: 422 `CHECK_DISQUALIFIED`; wrong status: 409 `INVALID_TRANSITION`; unknown check: 404 `CHECK_NOT_FOUND`. This endpoint does not reconsider an application-level rejection.

## Verification and remaining release work

- Baseline before the new suite: `npm test -- --runInBand` — 80 suites passed; 742 passed, 8 skipped, 750 total. `npm run test:e2e -- --runInBand` — 2 suites, 29/29 passed.
- Final `npm test -- --maxWorkers=2` — **81 suites passed; 759 passed, 8 skipped, 767 total**. Focused `verification.application-decision.spec.ts` — **17/17 passed**. Final `npm run test:e2e -- --runInBand` — **29/29 passed**; Jest emitted an open-handle warning. An earlier intermediate unit run had 758 passing tests and a worker teardown warning; the final onboarding regression increased the passing count to 759.
- Initial new integration run — 7 passed, 1 failed: the activated-worker test fixture omitted the database-required sign-off. Corrected the fixture, preserving the existing constraint. Subsequent eight-suite run — **119 passed, 1 failed of 120**: one 30-second timeout in existing `admin.api.int-spec.ts` (`changes an admin role, audited, and takes effect immediately`). The admin suite alone then passed **21/21**; the BUG-14 suite separately passed **8/8**, including contract export. The eight-suite group was not rerun as a whole.
- `npx prisma generate`, `npx prisma validate`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, and `npm run check:migrations` were observed successful after corrections. Final migration-order output: `ok (2 new migration(s) after origin/main)`.
- All 55 migrations, including `20261203090000_worker_application_rejection`, applied to a freshly created **local** `sevanest_bug14_20261203_ci` database. A follow-up actor-FK index migration (`20261203100000_worker_application_decision_actor_index`) brought the count to 56 without rewriting the already-applied migration. Redis was local. Read-only schema checks confirmed RLS, no public-access policies, enabled append-only trigger and both FK indexes. No reset/drop/truncate was used.
- Following the user's explicit instruction in this turn, the specified **hosted development database** was matched to local configuration without printing credentials. Initial ledger: **54 applied, exactly two BUG-14 migrations pending**. `node tmp/bug14-hosted.cjs migrate` applied those two migrations; final ledger: **56 applied, zero pending/unfinished**; Prisma status: **Database schema is up to date!** Both columns, RLS, indexes and Operations Admin/Super Admin rejection plus Super-Admin-only reconsideration permission mappings were verified. No reported applicant was rejected or reconsidered as a test.
- Drift check (`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`, local `_ci` target) — **exit 2, not clean**. Differences involve the older `find_another_worker_requests` index name, `replacement_reason_settings` index/default, and UUID defaults on bank/wallet/withdrawal tables. Comparing the same database with a schema read from unchanged HEAD reproduced those same differences plus the expected removal of the new BUG-14 fields/table. No BUG-14 table/column difference appeared against the new schema. The unrelated drift was not silently corrected.
- A direct ad hoc TypeScript OpenAPI export failed on a pre-existing forward class metadata reference in `attendance.dto.ts`; export was retried using the repository's Jest transform. This did not change attendance code.

NOT verified: full repository integration suite; real SMS/push/storage providers; the reported worker's live data; authenticated Render rejection/reconsideration behavior; Render deployment or CI result. The frontend's reported 77 regression tests were not run here. No frontend code was changed.

Release authorization: the user explicitly requested committing to `main` and applying the hosted development migrations; this report is prepared for that authorized commit. NOT done as of these checks: push, Render application deployment, or a deployment-complete notification. AGENTS.md section 6 requires explicit push authorization. Once released, verify the two new paths in live OpenAPI and exercise rejection/reconsideration using an approved disposable staging applicant before asking the frontend to verify integration. Do not mutate the reported real applicant as a test. Rotate the database credential that was pasted in chat; it was excluded from files, logs and staging.
