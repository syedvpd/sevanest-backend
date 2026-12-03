# Operations Admin BUG-24 and BUG-32 — backend investigation, 2026-12-03

## Status and scope

**BUG-24:** the reported unauthorized verification was not reproduced. Existing HTTP authorization is enforced with default roles in a new real-PostgreSQL regression suite. Authenticated Render authorization and final frontend manual acceptance remain **NOT verified**.

**BUG-32:** backend ownership of the reported CSV format is confirmed. The existing implementation deliberately returns an invoice/reference export, with an explicit column allowlist. Operations Admin is authorized by default through `payment.view`. A replacement human-readable format is a **requirement clarification**, tracked as Q-145; no supplied approved requirement specifies replacement labels, units, timezone or removal of reconciliation identifiers. No functional export or authorization change was made.

The frontend findings, 97/97 frontend tests, `paymentRepository.ts:1089–1105`, and GAP-BE-020 lines 382–392 are user-reported evidence. This backend checkout contains neither that frontend source nor `admin-portal-backend-endpoint-gap-report.md` or the original Excel workbook. The latest user message supplies the original BUG-32 symptom: Operations Admin → Payments Management → Export CSV (Backend) contains `payment_id`, `booking_id`, `amount_minor`, gateway IDs and raw UTC timestamps. No screenshots or original CSV were supplied.

Recovery: `git fetch origin` succeeded; `main` and `origin/main` both pointed to `0987461` at investigation time. Unrelated availability-service whitespace changes and the pre-existing untracked plans, QA directories and database script were preserved. No release/frontend workspace was modified.

## BUG-24: supported backend contract

All paths below have `/api/v1` as prefix and require an authenticated **ADMIN** user plus the listed permission. Permissions come from persisted roles on each request, rather than role names embedded in a stale access token.

| Method/path | Required permission | Additional behavior |
| --- | --- | --- |
| POST `/admin/verification/checks/{checkId}/start-review` | `verification.review` | Claim SUBMITTED or unclaimed IN_REVIEW. Own repeated claim is a no-op; another reviewer's claim returns 409 CHECK_ALREADY_ASSIGNED. |
| POST `.../{checkId}/approve` | `verification.decide` | IN_REVIEW; claimant or a holder of `verification.reassign`; approval prerequisites still apply. Body: optional `remarks`, `recheckAt`. |
| POST `.../{checkId}/reject` | `verification.decide` | IN_REVIEW; claimant or a holder of `verification.reassign`. Body: approved `reasonCode`, optional `remarks` (required for OTHER). |
| POST `.../{checkId}/recheck` | `verification.decide` | APPROVED → IN_REVIEW, clears claim. Body: `{remarks}`. |
| POST `.../{checkId}/release-review` | `verification.review` | Claimant or a holder of `verification.reassign`; releases an active claim. Body: `{reason}`. |
| POST `.../{checkId}/reassign-review` | `verification.reassign` | Target must be an active ADMIN holding `verification.review`. Body: `{reviewerUserId, reason}`. |
| GET `/admin/verification/documents/{documentId}/link` | `verification.document.view` | Integrity/availability checks precede short-lived signed-link issuance; access is audited. |
| GET `/admin/workers/{workerId}/verification` | `verification.review` | Admin dossier; metadata does not include stored object paths or bypass signed-link authorization. |
| POST `.../{checkId}/notes`, PUT `.../{checkId}/document-details` | `verification.review` | Existing review-state and claim ownership rules apply. |

`POST .../{checkId}/re-verification` is **not** a supported route or alias; use `/recheck`. Successful decision/claim operations return HTTP 200 with `AdminWorkerVerificationResponse`. Missing permission/user type returns 403 FORBIDDEN before the service mutation. Missing authentication returns 401; an otherwise permitted reviewer acting on another claim receives 409 CHECK_NOT_ASSIGNED_TO_YOU. Normal state/validation errors retain their documented codes.

**FACT — implementation:** `src/app.module.ts:162` registers the global authentication/roles/permissions guards. `src/modules/auth/guards/permissions.guard.ts:28` enforces every permission declared by each handler; `authorization.service.ts:20` resolves authoritative access per request. `verification.controller.ts:194` onwards declares the independent handler permissions and ADMIN user type. `verification.service.ts:1438` locks each check transactionally; `:1538` enforces claim ownership for decisions. The normal callers of startReview/approve/reject/recheck/documentLink are the guarded verification controller methods; no frontend permission check is relied on by this backend. These service methods rely on the controller for the permission gate and enforce object/state constraints in the service; they do not introduce a separate role-name allowlist.

**DECISION — D-71, D-90, D-111:** Operations Admin does not receive `verification.review`, `verification.decide` or `verification.document.view` by default. It intentionally retains `verification.reassign`, `verification.signoff`, `worker.activate`, and the separate application-level `worker.reject`. Those permissions do not bypass the missing decision/document-view gate. Verification Executive, Verification Supervisor and Super Admin retain the check-review permissions. The actual backend role is `VERIFICATION_SUPERVISOR`; no role code `VERIFICATION_ADMIN` exists. A frontend label “Verification Admin” must identify its configured role rather than assume a backend alias.

**UNKNOWN — deployed grants:** `rbac-seed.service.ts` only fills an empty non-super role; it preserves later administrator changes. An Operations Admin with an additional role or a customized permission mapping can have more rights than the default. This session did not read deployed grants or authenticate as that live principal, so defaults and OpenAPI must not be presented as proof of a live 403.

## BUG-32: purpose, serialization and authorization

**FACT — implementation:** the endpoint is `GET /api/v1/admin/payments-export?from=YYYY-MM-DD&to=YYYY-MM-DD`, protected by ADMIN user type and `payment.view` (`payment.controller.ts:270`). Operations Admin receives that permission in `DEFAULT_ROLE_PERMISSIONS`; users without it do not gain access from viewing a frontend button. Super Admin also has it; the default Verification Executive/Supervisor roles do not.

`PaymentService.exportCsv` (`payment.service.ts:1001`) obtains date-filtered payment records, maps a fixed header and row list, applies the shared `csvCell` escaping function, and returns CSV text. It does **not** serialize arbitrary API object keys. `PaymentRepository.listForExport` filters by payment creation time, orders by creation time then ID, and requests one extra row to detect overflow. The frontend passthrough described by the user therefore preserves a deliberate backend format; it is not the source of the column names.

Implemented/published CSV header, before and after this investigation (unchanged):

```csv
payment_id,booking_id,status,amount_minor,currency,receipt_number,provider_order_id,provider_payment_id,paid_at,refund_status,refunded_at,created_at
```

| Aspect | Existing supported behavior |
| --- | --- |
| Purpose | Invoice/payment reference export for reconciliation; PRD p5, SRS p10 FR-PAY-006/007, FRD p12 FM-07 retain gateway references for reconciliation. |
| Amount | Integer currency minor units; e.g. a fictional `12500,INR` means INR 125.00. No rounding or conversion is performed during export. |
| Dates | ISO timestamps serialized with `toISOString()` (UTC); missing timestamps remain empty. Date-range selection uses inclusive India calendar dates. |
| Status | Stored payment status; `refund_status` is populated for statuses beginning with REFUND. No presentation labels are invented. |
| Scope | All matching payment creation dates, not the current page; no page, booking/customer or status filter is defined for this export DTO. |
| Bounds | Maximum 366 calendar days inclusive and 5,000 rows. Overflow returns 413, rather than silent truncation; invalid dates/ranges return 400. |
| Encoding/safety | UTF-8 text/csv, attachment payments.csv, CRLF rows, comma/quote/newline escaping, spreadsheet-formula neutralization while retaining negative numeric values. |
| Data/audit | IDs and gateway/receipt references; no customer name/mobile/card data. Audit action `payment.export` records range and row count, not exported financial rows. |

The separate `GET /admin/reports/export/payment-collections` uses `report.view` and aggregate report data (D-62). It is not a replacement transaction/refund/settlement CSV contract. No frontend refund/settlement export entry point was available for inspection, and no defect in those separate workflows is claimed.

**Conclusion:** the raw format and default Operations Admin access are intentional under the current contract. The supplied approved requirements support reference exports, but do not prescribe the exact human-facing CSV labels/order, currency display or timezone the tester expects. There is no evidence authorizing removal of payment, booking or gateway references. Q-145 blocks a presentation-schema change and closure of that presentation complaint. It does not block using the existing export. No arbitrary replacement schema, PII field, new role restriction, or browser-side concealment was introduced.

## Live deployment observations

Read-only `curl.exe --silent --show-error --fail --max-time 30` requests to the public Render `/docs/openapi.json` and `/health/ready` succeeded on 2026-12-03. The live contract contained start-review/approve/reject/recheck, signed document link, payments-export and report export; no re-verification alias was present. Payments-export described IDs/gateway references, required from/to, no customer PII, bounds and auditing. Readiness returned database up and Redis up.

**NOT verified:** authenticated live permission denials, actual deployed role mappings, deployed build SHA, a live CSV body, real frontend/manual integration, or external payment/storage providers. No live applicant, payment, refund or settlement mutation was attempted; no hosted migration was run; no new deployment is claimed.

## Regression evidence

The new `test/integration/verification.authorization.int-spec.ts` uses actual default role mappings, the real HTTP guards, PostgreSQL and Redis. Its five tests verify Operations Admin denials in SUBMITTED/IN_REVIEW/APPROVED states, unchanged worker/check/document/event/note/business-audit/outbox state, authorized Executive/Supervisor/Super Admin workflows, and permitted Operations Admin reassignment. It restores only the previously empty role mappings populated by this fixture. No functional source fix was necessary, so there is no claimed red-to-green reproduction of the original unauthorized UI behavior.

Tests ran in bounded Docker containers with no external network/published ports, empty allowlisted environments, read-only source/toolchain, scratch-only writable storage, CPU/memory/process/file/time limits, dummy identities and memory/fake providers. PostgreSQL/Redis shared only an isolated loopback namespace. All 56 existing migrations applied successfully to the fresh disposable `sevanest_bug24_ci` database. No new migration/schema change was needed. Ignored `tmp/bug24-sandbox.ps1` wraps the exact check commands below; it is a local helper, not a committed application dependency.

| Command | Observed result |
| --- | --- |
| `./tmp/bug24-sandbox.ps1 authorization` | 1 suite, **5/5 passed**. |
| `./tmp/bug24-sandbox.ps1 adjacent` | Sequential retry: **4 suites, 88/88 passed** (verification.api, verification.assignment, verification.decisions, users.api). |
| `./tmp/bug24-sandbox.ps1 csv` | Existing actual serialized CSV test: **1 passed, 33 skipped, 34 total** in gap.closing; exact columns, payment reference/status row, no mobile, audit, date validation, customer 403 and anonymous 401. This is a targeted test, not the entire gap suite. |
| `./tmp/bug24-sandbox.ps1 e2e` | **2 suites, 29/29 passed**; emitted localhost DNS/open-handle diagnostics in the isolated environment. |
| `./tmp/bug24-sandbox.ps1 typecheck` | Current installed dependencies mounted read-only: exit 0. |
| `./tmp/bug24-sandbox.ps1 typecheck`, `./tmp/bug24-sandbox.ps1 lint` after completing the disposable cached toolchain | Both exit 0. |
| `./tmp/bug24-sandbox.ps1 format` | New regression test: all matched files use Prettier style. |
| `./tmp/bug24-sandbox.ps1 formatAll` | Exit 1, only the pre-existing availability.service.ts whitespace edit warned; left untouched. |
| `./tmp/bug24-sandbox.ps1 unit` (first run, two workers) | **81 suites passed, 1 failed; 765 tests passed, 1 failed, 8 skipped, 774 total**. Existing password-hasher “rejects absurd cost parameters” test exceeded 30 seconds. |
| `./tmp/bug24-sandbox.ps1 unit` (serial retry) | **No final Jest summary**. Docker events for this named container recorded `oom` and `die 137`; the wrapper returned exit 1. This is not a passing full unit run. |

Initial attempts and remaining static/unit results are recorded in CURRENT_STATE.md. The first adjacent run overlapped my CSV fixture setup and received required checks `[IDENTITY]` instead of `[IDENTITY, ADDRESS]`: **87 passed, 1 failed**. Serializing these DB-mutating groups resolved it without changing source/assertions. Initial cached toolchain lacked Sentry; its import/type resolution failures were runner failures, not a BUG-24 reproduction. Existing local dependencies were reused without installs or downloads.

I initially treated the password-test timeout as resource contention. The serial retry instead established an OOM termination; ordinary contention is not a confirmed explanation. The untouched PasswordHasher.verify passes parsed stored cost parameters to scrypt without an explicit cost ceiling, and that existing test supplies N=2^30. No live password-flow vulnerability or complete causal diagnosis is claimed here, and this unrelated hashing logic/test was not changed or skipped to manufacture a green suite.

**NOT run:** complete repository integration suite, frontend build/Docker localhost:8080/healthz checks, or backend build (no application source changed). No frontend regression count supplied by the user is represented as personally rerun. No payment/refund business logic, financial records on a hosted system, response schema, authorization rule or CSV output was changed.

Skill used: focused guidance from `security-audit`, not a full audit or penetration test. The frontend-only skills named in the supplied investigation brief were not available in this backend checkout; no skill installation or repeated environment setup was performed for a missing frontend workspace.

## Manual acceptance and developer questions

1. On an **approved test applicant/check**, use a real Operations Admin account; capture only `roles` and `permissions` from `GET /api/v1/users/me` (omit tokens, identity/contact fields). Confirm absence of review/decide/document-view grants, including additional roles. Try the four supported mutation paths and signed-link GET: expect 403 and unchanged check/document/event state. Keep reassignment/sign-off/activation authorization separate.
2. With approved Executive, Supervisor and Super Admin test accounts, upload/confirm/submit a fixture document, issue its link, claim, approve, request `/recheck`, claim and reject using BLURRY_IMAGE. Expect 200 at permitted transitions. Verify a second ordinary reviewer cannot decide another reviewer's claim (409). Do not test this against an ordinary applicant.
3. Operations Admin → Payments Management → Export CSV (Backend): select a small date range containing approved test payments. Network must call `/api/v1/admin/payments-export?from=...&to=...`. Compare the downloaded CSV to the exact 12-column header above, integer minor units, stored statuses and UTC timestamps. Retain receipt/payment/booking/gateway references. Customer name/mobile/card data must not appear. Scope is all matching creation dates within the cap; empty ranges still have a header. Validate 400 invalid date, 413 overflow with local fixtures, and 403 without payment.view. Error bodies must remain JSON rather than a misleading downloadable error file.
4. Ask product/frontend/backend owners: **What exact human-readable labels/order, amount units and timezone are approved for BUG-32, which reconciliation references must remain, and should the new format be additive to preserve existing CSV consumers?** Also request sanitized deployed roles/permissions and results using an approved live BUG-24 fixture. These are contract/evidence questions, not a request to remove gateway references or change access without a decision.

No commit or push is implied by successful local checks: the user conditioned this task's commit on both bugs being resolved. BUG-32's replacement presentation contract and live BUG-24 acceptance remain open. New tests remain local, as requested in the supplied brief.
