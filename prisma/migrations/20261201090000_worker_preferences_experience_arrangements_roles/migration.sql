-- BUG-IOS-WA-007: per-service experience on worker_skills (nullable for backward compatibility)
ALTER TABLE "worker_skills"
  ADD COLUMN "experience_months" INTEGER;

ALTER TABLE "worker_skills"
  ADD CONSTRAINT "worker_skills_experience_months_chk"
  CHECK ("experience_months" IS NULL OR ("experience_months" >= 0 AND "experience_months" <= 1200));

-- BUG-IOS-WA-008 & BUG-IOS-WA-009: multiple work arrangements + arrangement-specific pay/days/shift
ALTER TABLE "worker_work_preferences"
  DROP CONSTRAINT "worker_work_preferences_pkey";

ALTER TABLE "worker_work_preferences"
  ADD COLUMN "expected_salary" DECIMAL(12, 2),
  ADD COLUMN "available_days" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "shift_preference" TEXT;

ALTER TABLE "worker_work_preferences"
  ADD CONSTRAINT "worker_work_preferences_pkey" PRIMARY KEY ("worker_id", "engagement_preference");

ALTER TABLE "worker_work_preferences"
  ADD CONSTRAINT "worker_work_preferences_salary_chk"
  CHECK ("expected_salary" IS NULL OR "expected_salary" > 0);

CREATE INDEX "worker_work_preferences_worker_id_idx" ON "worker_work_preferences"("worker_id");

-- BUG-IOS-WA-009 & BUG-IOS-WA-031: role-scoped and arrangement-scoped availability time windows
ALTER TABLE "worker_time_windows"
  ADD COLUMN "category_id" UUID,
  ADD COLUMN "engagement_preference" "EngagementPreference";

ALTER TABLE "worker_time_windows"
  ADD CONSTRAINT "worker_time_windows_category_id_fkey"
  FOREIGN KEY ("category_id") REFERENCES "service_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "worker_time_windows_worker_id_category_id_idx"
  ON "worker_time_windows"("worker_id", "category_id");

CREATE INDEX "worker_time_windows_worker_id_engagement_preference_idx"
  ON "worker_time_windows"("worker_id", "engagement_preference");

ALTER TABLE "worker_time_windows"
  DROP CONSTRAINT "worker_time_windows_no_overlap";

ALTER TABLE "worker_time_windows"
  ADD CONSTRAINT "worker_time_windows_no_overlap_general"
  EXCLUDE USING gist (
    "worker_id" WITH =,
    int4range("start_minute"::int, "end_minute"::int) WITH &&
  )
  WHERE ("category_id" IS NULL AND "engagement_preference" IS NULL);

ALTER TABLE "worker_time_windows"
  ADD CONSTRAINT "worker_time_windows_no_overlap_role"
  EXCLUDE USING gist (
    "worker_id" WITH =,
    "category_id" WITH =,
    int4range("start_minute"::int, "end_minute"::int) WITH &&
  )
  WHERE ("category_id" IS NOT NULL AND "engagement_preference" IS NULL);

ALTER TABLE "worker_time_windows"
  ADD CONSTRAINT "worker_time_windows_no_overlap_arrangement"
  EXCLUDE USING gist (
    "worker_id" WITH =,
    "engagement_preference" WITH =,
    int4range("start_minute"::int, "end_minute"::int) WITH &&
  )
  WHERE ("category_id" IS NULL AND "engagement_preference" IS NOT NULL);

ALTER TABLE "worker_time_windows"
  ADD CONSTRAINT "worker_time_windows_no_overlap_role_arrangement"
  EXCLUDE USING gist (
    "worker_id" WITH =,
    "category_id" WITH =,
    "engagement_preference" WITH =,
    int4range("start_minute"::int, "end_minute"::int) WITH &&
  )
  WHERE ("category_id" IS NOT NULL AND "engagement_preference" IS NOT NULL);
