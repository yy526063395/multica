CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_review_eval_case_workspace ON review_eval_case (workspace_id, workflow_id, created_at DESC);
