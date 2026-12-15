-- Performance optimization indexes for admin listings, auth sessions, verification checks, and global attendance.

CREATE INDEX IF NOT EXISTS "sessions_user_id_device_id_revoked_at_idx"
  ON "sessions" ("user_id", "device_id", "revoked_at");

CREATE INDEX IF NOT EXISTS "customer_addresses_customer_id_is_active_is_default_updated_idx"
  ON "customer_addresses" ("customer_id", "is_active", "is_default", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "worker_profiles_onboarding_activated_signed_off_idx"
  ON "worker_profiles" ("onboarding_status", "activated_at", "verification_signed_off_at");

CREATE INDEX IF NOT EXISTS "worker_verification_checks_worker_type_status_recheck_idx"
  ON "worker_verification_checks" ("worker_id", "check_type", "status", "recheck_at");

CREATE INDEX IF NOT EXISTS "attendance_records_date_id_desc_idx"
  ON "attendance_records" ("date" DESC, "id" DESC);
