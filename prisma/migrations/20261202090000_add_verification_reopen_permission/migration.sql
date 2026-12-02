-- Add Super-Admin-only permission for reopening non-terminally rejected verification checks.
INSERT INTO "permissions" ("id", "code", "description")
VALUES (
  gen_random_uuid(),
  'verification.reopen',
  'Reopen a non-terminally rejected verification check (Super Admin only)'
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'SUPER_ADMIN'
  AND p."code" = 'verification.reopen'
ON CONFLICT DO NOTHING;
