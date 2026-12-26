-- Mark existing Code Review Expert and Browser Functional Testing agents as
-- protected built-in user agents via system_key so they cannot be archived or deleted.
UPDATE agent
SET system_key = 'review_code_expert'
WHERE kind = 'user'
  AND archived_at IS NULL
  AND (system_key IS NULL OR system_key = '')
  AND name = '代码审核专家';

UPDATE agent
SET system_key = 'review_browser_tester'
WHERE kind = 'user'
  AND archived_at IS NULL
  AND (system_key IS NULL OR system_key = '')
  AND name IN ('浏览器功能测试助手', '浏览器功能测试');
