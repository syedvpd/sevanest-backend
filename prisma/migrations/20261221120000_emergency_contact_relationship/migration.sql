-- Add emergency contact relationship field to worker profiles (nullable; never fabricated for existing records).
ALTER TABLE "worker_profiles" ADD COLUMN IF NOT EXISTS "emergency_contact_relationship" TEXT;
