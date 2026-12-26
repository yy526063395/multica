CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_review_workflow_webhook_token ON review_workflow (webhook_token) WHERE webhook_token <> '';
