-- Follow-up index for the decision actor foreign key. The earlier migration has already
-- been applied to a local validation database and is intentionally not rewritten.
CREATE INDEX "worker_application_decisions_actor_user_id_idx"
ON "worker_application_decisions"("actor_user_id");
