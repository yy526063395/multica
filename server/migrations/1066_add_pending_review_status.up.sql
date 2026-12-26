-- Add workspace "待审核" (pending_review) status so agent-delivered work waits
-- for explicit review initiation instead of appearing as actively "in_review".
-- Clicking the Review trigger transitions the issue from pending_review -> in_review
-- and dispatches the built-in review and browser test agents.

INSERT INTO issue_status (
    workspace_id, key, name, description, category, color, icon, is_system, position, parks_agent
)
SELECT
    w.id,
    'pending_review',
    '待审核',
    '工作已交付，等待点击审核后进入审核中并拉起内置审核与测试智能体。',
    'started',
    '#a855f7',
    '',
    FALSE,
    0,
    TRUE
FROM workspace w
ON CONFLICT (workspace_id, key) DO NOTHING;

-- Backfill existing in_review issues that have not yet started an automated
-- review run into pending_review so they clearly show the Review button.
UPDATE issue i
SET status = 'pending_review',
    updated_at = now()
WHERE i.status = 'in_review'
  AND NOT EXISTS (
      SELECT 1
      FROM review_item ri
      WHERE ri.workspace_id = i.workspace_id
        AND ri.source_issue_id = i.id
  );
