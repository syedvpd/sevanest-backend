-- Sync emergency contact update/override permissions into existing databases and grant them to SUPER_ADMIN.
INSERT INTO "permissions" ("id", "code", "description") VALUES
  (gen_random_uuid(), 'worker.emergency_contact.update', 'Update a worker emergency contact after support verification (audited)'),
  (gen_random_uuid(), 'worker.emergency_contact.override', 'Override an emergency contact update request decision with justification (Super Admin only)')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."code" = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;
