CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_review_item_workspace_workflow ON review_item (workspace_id, workflow_id, created_at DESC);
