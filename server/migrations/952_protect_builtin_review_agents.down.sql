UPDATE agent
SET system_key = NULL
WHERE system_key IN ('review_code_expert', 'review_browser_tester');
