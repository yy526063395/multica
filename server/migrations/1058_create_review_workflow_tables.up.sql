-- Universal review workflow persistence tables (no foreign keys/cascades;
-- relationships and workspace cleanup are enforced in application code).

CREATE TABLE IF NOT EXISTS review_workflow (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT 'code',
    status TEXT NOT NULL DEFAULT 'active',
    ai_reviewer_agent_id UUID,
    test_agent_id UUID,
    webhook_token TEXT NOT NULL DEFAULT '',
    layers JSONB NOT NULL DEFAULT '[]'::jsonb,
    ai_review JSONB NOT NULL DEFAULT '{}'::jsonb,
    risk_policy JSONB NOT NULL DEFAULT '{}'::jsonb,
    convergence JSONB NOT NULL DEFAULT '{}'::jsonb,
    context_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
    rollout JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_item (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    workflow_id UUID NOT NULL,
    identifier TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT 'code',
    author_name TEXT NOT NULL,
    author_type TEXT NOT NULL DEFAULT 'agent',
    owner_name TEXT NOT NULL,
    trusted_author BOOLEAN NOT NULL DEFAULT true,
    behind_feature_flag BOOLEAN NOT NULL DEFAULT false,
    changed_paths JSONB NOT NULL DEFAULT '[]'::jsonb,
    pr_url TEXT,
    source_issue_id UUID,
    ai_review_issue_id UUID,
    ai_review_task_id UUID,
    test_issue_id UUID,
    test_task_id UUID,
    rollback_issue_id UUID,
    revision INT NOT NULL DEFAULT 1,
    round INT NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'in_review',
    layer_results JSONB NOT NULL DEFAULT '[]'::jsonb,
    human_wait_minutes INT NOT NULL DEFAULT 0,
    caused_incident BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_finding (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    review_item_id UUID NOT NULL,
    source TEXT NOT NULL DEFAULT 'ai_review',
    severity TEXT NOT NULL DEFAULT 'important',
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    evidence TEXT NOT NULL DEFAULT '',
    bug_class TEXT,
    votes_for INT NOT NULL DEFAULT 1,
    votes_total INT NOT NULL DEFAULT 1,
    round_found INT NOT NULL DEFAULT 1,
    resolution TEXT NOT NULL DEFAULT 'open',
    resolution_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_approval (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    review_item_id UUID NOT NULL,
    approver_id UUID,
    approver_name TEXT NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    note TEXT,
    approved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_eval_case (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    workflow_id UUID NOT NULL,
    title TEXT NOT NULL,
    source_ref TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT 'code',
    expected_layer TEXT NOT NULL DEFAULT 'ai_review',
    min_depth_required TEXT NOT NULL DEFAULT 'standard',
    requires_security_layer BOOLEAN NOT NULL DEFAULT false,
    requires_evidence_rule BOOLEAN NOT NULL DEFAULT true,
    verified_by TEXT NOT NULL DEFAULT '',
    last_passed BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS review_eval_run (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL,
    workflow_id UUID NOT NULL,
    ran_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    passed INT NOT NULL DEFAULT 0,
    total INT NOT NULL DEFAULT 0,
    score_pct INT NOT NULL DEFAULT 0,
    depth_snapshot TEXT NOT NULL DEFAULT 'standard'
);
