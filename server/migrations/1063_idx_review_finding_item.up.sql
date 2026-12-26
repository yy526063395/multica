CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_review_finding_item ON review_finding (review_item_id, created_at ASC);
