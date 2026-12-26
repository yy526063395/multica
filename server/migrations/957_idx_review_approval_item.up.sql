CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_review_approval_item ON review_approval (review_item_id, approved_at ASC);
