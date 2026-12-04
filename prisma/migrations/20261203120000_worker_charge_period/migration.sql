-- Additive, non-destructive column for BUG-37 (persistent charge period/basis per work arrangement).
ALTER TABLE "worker_work_preferences"
  ADD COLUMN IF NOT EXISTS "charge_period" TEXT;
