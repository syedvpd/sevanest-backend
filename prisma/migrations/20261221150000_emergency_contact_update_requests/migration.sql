-- CreateEnum
CREATE TYPE "EmergencyContactUpdateRequestStatus" AS ENUM ('SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED');

-- CreateTable
CREATE TABLE "emergency_contact_update_requests" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "contact_name" TEXT NOT NULL,
    "contact_mobile" TEXT NOT NULL,
    "contact_relationship" TEXT,
    "reason" TEXT,
    "status" "EmergencyContactUpdateRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "reviewer_user_id" UUID,
    "review_started_at" TIMESTAMPTZ(6),
    "remarks" TEXT,
    "rejection_reason" TEXT,
    "decision_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "is_escalated" BOOLEAN NOT NULL DEFAULT false,
    "escalated_at" TIMESTAMPTZ(6),
    "escalated_reason" TEXT,
    "overridden_by_user_id" UUID,
    "override_reason" TEXT,
    "overridden_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "emergency_contact_update_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emergency_contact_update_request_events" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "from_status" "EmergencyContactUpdateRequestStatus",
    "to_status" "EmergencyContactUpdateRequestStatus" NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "actor_role" TEXT,
    "remarks" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emergency_contact_update_request_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "emergency_contact_update_requests_worker_id_status_idx" ON "emergency_contact_update_requests"("worker_id", "status");

-- CreateIndex
CREATE INDEX "emergency_contact_update_requests_status_created_at_idx" ON "emergency_contact_update_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "emergency_contact_update_requests_is_escalated_status_idx" ON "emergency_contact_update_requests"("is_escalated", "status");

-- CreateIndex
CREATE INDEX "emergency_contact_update_request_events_request_id_created__idx" ON "emergency_contact_update_request_events"("request_id", "created_at");

-- AddForeignKey
ALTER TABLE "emergency_contact_update_requests" ADD CONSTRAINT "emergency_contact_update_requests_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "worker_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_contact_update_request_events" ADD CONSTRAINT "emergency_contact_update_request_events_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "emergency_contact_update_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
