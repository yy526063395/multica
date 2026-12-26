UPDATE issue
SET status = 'in_review',
    updated_at = now()
WHERE status = 'pending_review';

DELETE FROM issue_status
WHERE key = 'pending_review'
  AND is_system = FALSE;
