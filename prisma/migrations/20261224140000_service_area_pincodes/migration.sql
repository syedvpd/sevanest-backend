-- DEF-022: Persist service area PIN codes in the database.
ALTER TABLE "service_areas" ADD COLUMN IF NOT EXISTS "pincodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
