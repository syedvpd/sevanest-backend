-- BUG-46: Category-specific engagement preferences (per-category multi-select without overwriting other categories).
CREATE TABLE "worker_category_engagements" (
    "worker_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "engagement_preference" "EngagementPreference" NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "worker_category_engagements_pkey" PRIMARY KEY ("worker_id","category_id","engagement_preference")
);

CREATE INDEX "worker_category_engagements_worker_id_idx" ON "worker_category_engagements"("worker_id");

CREATE INDEX "worker_category_engagements_category_id_engagement_preferen_idx" ON "worker_category_engagements"("category_id", "engagement_preference");

ALTER TABLE "worker_category_engagements" ADD CONSTRAINT "worker_category_engagements_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "worker_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "worker_category_engagements" ADD CONSTRAINT "worker_category_engagements_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "service_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- BUG-64: Grant least-privilege scoped permission to update a worker's emergency contact after support verification.
INSERT INTO "permissions" ("id", "code", "description")
VALUES (
  gen_random_uuid(),
  'worker.emergency_contact.update',
  'Update a worker emergency contact after support verification'
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('SUPPORT_EXECUTIVE', 'OPERATIONS_ADMIN', 'SUPER_ADMIN')
  AND p."code" = 'worker.emergency_contact.update'
ON CONFLICT DO NOTHING;
