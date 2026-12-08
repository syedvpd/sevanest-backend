-- Grant worker.reveal_emergency_contact to VERIFICATION_EXECUTIVE and revoke from OPERATIONS_ADMIN.
-- SUPER_ADMIN retains all permissions; SUPPORT_EXECUTIVE remains denied.
INSERT INTO "permissions" ("id", "code", "description")
VALUES (
  gen_random_uuid(),
  'worker.reveal_emergency_contact',
  'Reveal a worker emergency contact with a stated reason (every reveal is audited)'
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('VERIFICATION_EXECUTIVE', 'SUPER_ADMIN')
  AND p."code" = 'worker.reveal_emergency_contact'
ON CONFLICT DO NOTHING;

DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."code" = 'OPERATIONS_ADMIN'
  AND p."code" = 'worker.reveal_emergency_contact';
