-- D-111 / BUG-14: reversible application decisions independent of verification checks.
ALTER TABLE "worker_profiles"
  ADD COLUMN "application_rejected_at" TIMESTAMPTZ(6),
  ADD COLUMN "application_rejection_reason" TEXT,
  ADD CONSTRAINT "worker_application_rejection_complete" CHECK (
    (application_rejected_at IS NULL AND application_rejection_reason IS NULL)
    OR (application_rejected_at IS NOT NULL AND length(btrim(application_rejection_reason)) BETWEEN 1 AND 1000 AND application_rejection_reason IS NOT NULL)
  );

CREATE TABLE "worker_application_decisions" (
  "id" UUID NOT NULL,
  "worker_id" UUID NOT NULL,
  "action" TEXT NOT NULL CHECK (action IN ('REJECT', 'RECONSIDER')),
  "reason" TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  "previous_status" TEXT NOT NULL,
  "new_status" TEXT NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "worker_application_decisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "worker_application_decisions_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "worker_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "worker_application_decisions_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "worker_application_decisions_worker_id_created_at_idx" ON "worker_application_decisions"("worker_id", "created_at");
CREATE TRIGGER "worker_application_decisions_append_only"
BEFORE UPDATE OR DELETE ON "worker_application_decisions"
FOR EACH ROW EXECUTE FUNCTION "append_only_reject_mutation"();
ALTER TABLE "worker_application_decisions" ENABLE ROW LEVEL SECURITY;

INSERT INTO "permissions" ("id", "code", "description") VALUES
  (gen_random_uuid(), 'worker.reject', 'Reject a pending worker application'),
  (gen_random_uuid(), 'worker.reconsider', 'Reconsider an application rejection (Super Admin only)')
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE (r.code IN ('SUPER_ADMIN', 'OPERATIONS_ADMIN') AND p.code = 'worker.reject')
   OR (r.code = 'SUPER_ADMIN' AND p.code = 'worker.reconsider')
ON CONFLICT DO NOTHING;
