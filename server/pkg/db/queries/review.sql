-- name: ListReviewWorkflows :many
SELECT * FROM review_workflow
WHERE workspace_id = $1
ORDER BY created_at ASC;

-- name: GetReviewWorkflow :one
SELECT * FROM review_workflow
WHERE id = $1 AND workspace_id = $2;

-- name: GetReviewWorkflowByWebhookToken :one
SELECT * FROM review_workflow
WHERE webhook_token = $1 AND webhook_token <> ''
LIMIT 1;

-- name: CreateReviewWorkflow :one
INSERT INTO review_workflow (
    workspace_id, name, description, domain, status,
    ai_reviewer_agent_id, test_agent_id, webhook_token,
    layers, ai_review, risk_policy, convergence, context_rules, rollout,
    created_by
)
VALUES (
    $1, $2, $3, $4, $5,
    $6, $7, $8,
    $9, $10, $11, $12, $13, $14,
    $15
)
RETURNING *;

-- name: UpdateReviewWorkflow :one
UPDATE review_workflow
SET name = $3,
    description = $4,
    domain = $5,
    status = $6,
    ai_reviewer_agent_id = $7,
    test_agent_id = $8,
    layers = $9,
    ai_review = $10,
    risk_policy = $11,
    convergence = $12,
    context_rules = $13,
    rollout = $14,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: DeleteReviewWorkflow :exec
DELETE FROM review_workflow
WHERE id = $1 AND workspace_id = $2;

-- name: ListReviewItemsByWorkspace :many
SELECT * FROM review_item
WHERE workspace_id = $1
ORDER BY created_at DESC;

-- name: ListReviewItemsBySourceIssue :many
SELECT * FROM review_item
WHERE workspace_id = $1 AND source_issue_id = $2
ORDER BY created_at DESC;

-- name: GetReviewItem :one
SELECT * FROM review_item
WHERE id = $1 AND workspace_id = $2;

-- name: GetReviewItemByTaskID :one
SELECT * FROM review_item
WHERE ai_review_task_id = $1 OR test_task_id = $1
LIMIT 1;

-- name: GetReviewItemByLinkedIssueID :one
SELECT * FROM review_item
WHERE ai_review_issue_id = $1 OR test_issue_id = $1
LIMIT 1;

-- name: CountReviewItemsInWorkspace :one
SELECT COUNT(*) FROM review_item
WHERE workspace_id = $1;

-- name: CreateReviewItem :one
INSERT INTO review_item (
    workspace_id, workflow_id, identifier, title, summary, domain,
    author_name, author_type, owner_name, trusted_author, behind_feature_flag,
    changed_paths, pr_url, source_issue_id,
    ai_review_issue_id, ai_review_task_id, test_issue_id, test_task_id,
    revision, round, status, layer_results, human_wait_minutes, caused_incident
)
VALUES (
    $1, $2, $3, $4, $5, $6,
    $7, $8, $9, $10, $11,
    $12, $13, $14,
    $15, $16, $17, $18,
    $19, $20, $21, $22, $23, $24
)
RETURNING *;

-- name: UpdateReviewItemState :one
UPDATE review_item
SET revision = $3,
    round = $4,
    status = $5,
    layer_results = $6,
    ai_review_issue_id = $7,
    ai_review_task_id = $8,
    test_issue_id = $9,
    test_task_id = $10,
    rollback_issue_id = $11,
    caused_incident = $12,
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: DeleteReviewItemsByWorkflow :exec
DELETE FROM review_item
WHERE workflow_id = $1 AND workspace_id = $2;

-- name: ListReviewFindingsByWorkspace :many
SELECT * FROM review_finding
WHERE workspace_id = $1
ORDER BY created_at ASC;

-- name: ListReviewFindingsByItem :many
SELECT * FROM review_finding
WHERE review_item_id = $1 AND workspace_id = $2
ORDER BY created_at ASC;

-- name: CreateReviewFinding :one
INSERT INTO review_finding (
    workspace_id, review_item_id, source, severity, title, detail,
    evidence, bug_class, votes_for, votes_total, round_found,
    resolution, resolution_note
)
VALUES (
    $1, $2, $3, $4, $5, $6,
    $7, $8, $9, $10, $11,
    $12, $13
)
RETURNING *;

-- name: UpdateReviewFindingResolution :one
UPDATE review_finding
SET resolution = $3,
    resolution_note = COALESCE($4, resolution_note),
    updated_at = now()
WHERE id = $1 AND workspace_id = $2
RETURNING *;

-- name: DeleteReviewFindingsByWorkflow :exec
DELETE FROM review_finding
WHERE review_finding.workspace_id = $1
  AND review_finding.review_item_id IN (
      SELECT ri.id FROM review_item ri WHERE ri.workflow_id = $2 AND ri.workspace_id = $1
  );

-- name: ListReviewApprovalsByWorkspace :many
SELECT * FROM review_approval
WHERE workspace_id = $1
ORDER BY approved_at ASC;

-- name: ListReviewApprovalsByItem :many
SELECT * FROM review_approval
WHERE review_item_id = $1 AND workspace_id = $2
ORDER BY approved_at ASC;

-- name: CreateReviewApproval :one
INSERT INTO review_approval (
    workspace_id, review_item_id, approver_id, approver_name, revision, note
)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: DeleteReviewApprovalsByWorkflow :exec
DELETE FROM review_approval
WHERE review_approval.workspace_id = $1
  AND review_approval.review_item_id IN (
      SELECT ri.id FROM review_item ri WHERE ri.workflow_id = $2 AND ri.workspace_id = $1
  );

-- name: ListReviewEvalCasesByWorkspace :many
SELECT * FROM review_eval_case
WHERE workspace_id = $1
ORDER BY created_at DESC;

-- name: ListReviewEvalCasesByWorkflow :many
SELECT * FROM review_eval_case
WHERE workspace_id = $1 AND workflow_id = $2
ORDER BY created_at DESC;

-- name: CreateReviewEvalCase :one
INSERT INTO review_eval_case (
    workspace_id, workflow_id, title, source_ref, domain,
    expected_layer, min_depth_required, requires_security_layer,
    requires_evidence_rule, verified_by, last_passed
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
RETURNING *;

-- name: UpdateReviewEvalCaseLastPassed :exec
UPDATE review_eval_case
SET last_passed = $3
WHERE id = $1 AND workspace_id = $2;

-- name: DeleteReviewEvalCasesByWorkflow :exec
DELETE FROM review_eval_case
WHERE workflow_id = $1 AND workspace_id = $2;

-- name: ListReviewEvalRunsByWorkspace :many
SELECT * FROM review_eval_run
WHERE workspace_id = $1
ORDER BY ran_at DESC
LIMIT 50;

-- name: CreateReviewEvalRun :one
INSERT INTO review_eval_run (
    workspace_id, workflow_id, passed, total, score_pct, depth_snapshot
)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: DeleteReviewEvalRunsByWorkflow :exec
DELETE FROM review_eval_run
WHERE workflow_id = $1 AND workspace_id = $2;

-- name: GetUserAgentBySystemKeyInWorkspace :one
SELECT * FROM agent
WHERE workspace_id = $1 AND kind = 'user' AND system_key = $2 AND archived_at IS NULL
LIMIT 1;

-- name: GetUserAgentByNamesInWorkspace :one
SELECT * FROM agent
WHERE workspace_id = $1 AND kind = 'user' AND archived_at IS NULL AND name = ANY($2::text[])
ORDER BY created_at ASC
LIMIT 1;

-- name: SetAgentSystemKey :one
UPDATE agent
SET system_key = $2, updated_at = now()
WHERE id = $1
RETURNING *;

-- name: CreateBuiltinReviewAgent :one
INSERT INTO agent (
    workspace_id, name, description, runtime_mode, runtime_config,
    runtime_id, visibility, permission_mode, max_concurrent_tasks,
    owner_id, instructions, custom_env, custom_args, kind, system_key
)
SELECT
    $1, $2, $3, 'local', '{}'::jsonb,
    $4, 'workspace', 'workspace', 2,
    $5, $6, '{}'::jsonb, '[]'::jsonb, 'user', $7
WHERE EXISTS (SELECT 1 FROM workspace WHERE workspace.id = $1 FOR KEY SHARE)
RETURNING *;
