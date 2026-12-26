import { z } from "zod";
import type {
  AiReviewConfig,
  ConvergencePolicy,
  HumanApprovalRecord,
  LayerRunResult,
  LayerRunStatus,
  ReviewAuthorType,
  ReviewBuiltinAgentSummary,
  ReviewContextRules,
  ReviewDepth,
  ReviewDomain,
  ReviewEvalCase,
  ReviewEvalRun,
  ReviewFinding,
  ReviewFindingResolution,
  ReviewFindingSeverity,
  ReviewFindingSource,
  ReviewItem,
  ReviewItemStatus,
  ReviewLayerConfig,
  ReviewLayerId,
  ReviewLayerRole,
  ReviewWorkflow,
  ReviewWorkflowStatus,
  ReviewWorkspaceData,
  IssueReviewsData,
  RiskApprovalPolicy,
  RiskTier,
  RolloutRecoveryPolicy,
} from "./types";

const KNOWN_DOMAINS = new Set<ReviewDomain>(["code", "docs", "release", "design", "custom"]);
const KNOWN_DEPTHS = new Set<ReviewDepth>(["quick", "standard", "deep"]);
const KNOWN_LAYER_IDS = new Set<ReviewLayerId>([
  "verification",
  "required_checks",
  "ai_review",
  "security_review",
  "human_approval",
  "rollout_recovery",
]);
const KNOWN_LAYER_ROLES = new Set<ReviewLayerRole>(["automated", "human_scaled", "recovery"]);
const KNOWN_LAYER_STATUSES = new Set<LayerRunStatus>([
  "passed",
  "failed",
  "running",
  "waiting_human",
  "skipped",
]);
const KNOWN_ITEM_STATUSES = new Set<ReviewItemStatus>([
  "in_review",
  "needs_human",
  "blocked",
  "ready",
  "shipped",
  "reverted",
]);
const KNOWN_SEVERITIES = new Set<ReviewFindingSeverity>(["important", "nit", "pre_existing"]);
const KNOWN_SOURCES = new Set<ReviewFindingSource>([
  "ai_review",
  "security_review",
  "verification",
]);
const KNOWN_RESOLUTIONS = new Set<ReviewFindingResolution>([
  "open",
  "fixed",
  "resolved_with_reason",
  "false_positive",
  "intentional",
  "ignored",
]);

function coerceDomain(v: string | undefined): ReviewDomain {
  return v && KNOWN_DOMAINS.has(v as ReviewDomain) ? (v as ReviewDomain) : "custom";
}

function coerceDepth(v: string | undefined): ReviewDepth {
  return v && KNOWN_DEPTHS.has(v as ReviewDepth) ? (v as ReviewDepth) : "standard";
}

function coerceLayerId(v: string | undefined): ReviewLayerId {
  return v && KNOWN_LAYER_IDS.has(v as ReviewLayerId) ? (v as ReviewLayerId) : "ai_review";
}

function coerceLayerRole(v: string | undefined): ReviewLayerRole {
  return v && KNOWN_LAYER_ROLES.has(v as ReviewLayerRole) ? (v as ReviewLayerRole) : "automated";
}

function coerceLayerStatus(v: string | undefined): LayerRunStatus {
  return v && KNOWN_LAYER_STATUSES.has(v as LayerRunStatus) ? (v as LayerRunStatus) : "skipped";
}

function coerceItemStatus(v: string | undefined): ReviewItemStatus {
  return v && KNOWN_ITEM_STATUSES.has(v as ReviewItemStatus) ? (v as ReviewItemStatus) : "in_review";
}

function coerceSeverity(v: string | undefined): ReviewFindingSeverity {
  return v && KNOWN_SEVERITIES.has(v as ReviewFindingSeverity)
    ? (v as ReviewFindingSeverity)
    : "important";
}

function coerceSource(v: string | undefined): ReviewFindingSource {
  return v && KNOWN_SOURCES.has(v as ReviewFindingSource) ? (v as ReviewFindingSource) : "ai_review";
}

function coerceResolution(v: string | undefined): ReviewFindingResolution {
  return v && KNOWN_RESOLUTIONS.has(v as ReviewFindingResolution)
    ? (v as ReviewFindingResolution)
    : "open";
}

const ReviewLayerConfigSchema = z
  .object({
    id: z.string().default("ai_review"),
    role: z.string().default("automated"),
    enabled: z.boolean().default(true),
    blocking: z.boolean().default(true),
    checks: z.array(z.string()).default([]),
  })
  .transform(
    (v): ReviewLayerConfig => ({
      id: coerceLayerId(v.id),
      role: coerceLayerRole(v.role),
      enabled: v.enabled,
      blocking: v.blocking,
      checks: v.checks,
    }),
  );

const AiReviewConfigSchema = z
  .object({
    depth: z.string().default("standard"),
    parallelReviewers: z.number().default(3),
    verifierQuorum: z.number().default(3),
    verifierTotal: z.number().default(4),
    dropStyleNits: z.boolean().default(true),
    requireEvidence: z.boolean().default(true),
  })
  .default({
    depth: "standard",
    parallelReviewers: 3,
    verifierQuorum: 3,
    verifierTotal: 4,
    dropStyleNits: true,
    requireEvidence: true,
  })
  .transform(
    (v): AiReviewConfig => ({
      depth: coerceDepth(v.depth),
      parallelReviewers: v.parallelReviewers,
      verifierQuorum: v.verifierQuorum,
      verifierTotal: v.verifierTotal,
      dropStyleNits: v.dropStyleNits,
      requireEvidence: v.requireEvidence,
    }),
  );

const RiskTierRuleSchema = z.object({
  tier: z.string().default("medium"),
  requiredHumanApprovals: z.number().default(1),
  criteria: z.string().default(""),
});

const DEFAULT_RISK_POLICY: RiskApprovalPolicy = {
  tiers: {
    low: { tier: "low", requiredHumanApprovals: 0, criteria: "" },
    medium: { tier: "medium", requiredHumanApprovals: 1, criteria: "" },
    high: { tier: "high", requiredHumanApprovals: 2, criteria: "" },
  },
  secondClassifierEscalation: true,
  trustedAuthorsOnlyForLightPaths: true,
  botNeverReplacesHuman: true,
  dismissApprovalsOnNewRevision: true,
  sensitivePatterns: [],
};

const RiskApprovalPolicySchema = z
  .object({
    tiers: z.record(z.string(), RiskTierRuleSchema).optional(),
    secondClassifierEscalation: z.boolean().default(true),
    trustedAuthorsOnlyForLightPaths: z.boolean().default(true),
    botNeverReplacesHuman: z.boolean().default(true),
    dismissApprovalsOnNewRevision: z.boolean().default(true),
    sensitivePatterns: z.array(z.string()).default([]),
  })
  .default({
    secondClassifierEscalation: true,
    trustedAuthorsOnlyForLightPaths: true,
    botNeverReplacesHuman: true,
    dismissApprovalsOnNewRevision: true,
    sensitivePatterns: [],
  })
  .transform((v): RiskApprovalPolicy => {
    const mapTier = (tier: RiskTier, fallbackCount: number) => {
      const raw = v.tiers?.[tier];
      return {
        tier,
        requiredHumanApprovals: raw?.requiredHumanApprovals ?? fallbackCount,
        criteria: raw?.criteria ?? "",
      };
    };
    return {
      tiers: {
        low: mapTier("low", 0),
        medium: mapTier("medium", 1),
        high: mapTier("high", 2),
      },
      secondClassifierEscalation: v.secondClassifierEscalation,
      trustedAuthorsOnlyForLightPaths: v.trustedAuthorsOnlyForLightPaths,
      botNeverReplacesHuman: v.botNeverReplacesHuman,
      dismissApprovalsOnNewRevision: v.dismissApprovalsOnNewRevision,
      sensitivePatterns: v.sensitivePatterns,
    };
  });

const ConvergencePolicySchema = z
  .object({
    maxRounds: z.number().default(3),
    diffOnlyAfterRound: z.number().default(1),
    flagClassOfBug: z.boolean().default(true),
    noRepeatFindings: z.boolean().default(true),
    nightlySweepEnabled: z.boolean().default(false),
  })
  .default({
    maxRounds: 3,
    diffOnlyAfterRound: 1,
    flagClassOfBug: true,
    noRepeatFindings: true,
    nightlySweepEnabled: false,
  })
  .transform((v): ConvergencePolicy => v);

const ReviewContextRulesSchema = z
  .object({
    contextDocPath: z.string().default("REVIEW.md"),
    failureDefinition: z.string().default(""),
    guidelines: z.string().default(""),
    skipPatterns: z.array(z.string()).default([]),
  })
  .default({
    contextDocPath: "REVIEW.md",
    failureDefinition: "",
    guidelines: "",
    skipPatterns: [],
  })
  .transform((v): ReviewContextRules => v);

const RolloutRecoveryPolicySchema = z
  .object({
    mergeQueue: z.boolean().default(true),
    internalDogfoodingFlag: z.boolean().default(true),
    gradualChannelRelease: z.boolean().default(true),
    oneStepRollback: z.boolean().default(true),
    circuitBreakerRevertThresholdPct: z.number().default(5),
    circuitBreakerIncidentLimit: z.number().default(2),
  })
  .default({
    mergeQueue: true,
    internalDogfoodingFlag: true,
    gradualChannelRelease: true,
    oneStepRollback: true,
    circuitBreakerRevertThresholdPct: 5,
    circuitBreakerIncidentLimit: 2,
  })
  .transform((v): RolloutRecoveryPolicy => v);

export const ReviewBuiltinAgentSummarySchema = z
  .object({
    id: z.string().default(""),
    name: z.string().default(""),
    system_key: z.string().default(""),
    status: z.string().default("idle"),
    protected: z.boolean().default(true),
  })
  .transform(
    (v): ReviewBuiltinAgentSummary => ({
      id: v.id,
      name: v.name,
      systemKey: v.system_key,
      status: v.status,
      protected: v.protected,
    }),
  );

export const ReviewWorkflowSchema = z
  .object({
    id: z.string(),
    workspace_id: z.string().optional(),
    name: z.string().default(""),
    description: z.string().default(""),
    domain: z.string().default("code"),
    status: z.string().default("active"),
    ai_reviewer_agent_id: z.string().nullable().optional(),
    test_agent_id: z.string().nullable().optional(),
    webhook_path: z.string().default(""),
    webhook_url: z.string().default(""),
    layers: z.array(ReviewLayerConfigSchema).default([]),
    ai_review: AiReviewConfigSchema,
    risk_policy: RiskApprovalPolicySchema,
    convergence: ConvergencePolicySchema,
    context_rules: ReviewContextRulesSchema,
    rollout: RolloutRecoveryPolicySchema,
    created_at: z.string().default(""),
    updated_at: z.string().default(""),
  })
  .transform(
    (v): ReviewWorkflow => ({
      id: v.id,
      workspaceId: v.workspace_id,
      name: v.name,
      description: v.description,
      domain: coerceDomain(v.domain),
      status: (v.status === "paused" ? "paused" : "active") as ReviewWorkflowStatus,
      aiReviewerAgentId: v.ai_reviewer_agent_id ?? null,
      testAgentId: v.test_agent_id ?? null,
      webhookPath: v.webhook_path,
      webhookUrl: v.webhook_url,
      layers: v.layers,
      aiReview: v.ai_review,
      riskPolicy: v.risk_policy,
      convergence: v.convergence,
      contextRules: v.context_rules,
      rollout: v.rollout,
      createdAt: v.created_at,
      updatedAt: v.updated_at,
    }),
  );

const ReviewLayerRunResultSchema = z
  .object({
    layerId: z.string().default("ai_review"),
    status: z.string().default("skipped"),
    summary: z.string().default(""),
    durationSec: z.number().optional(),
  })
  .transform(
    (v): LayerRunResult => ({
      layerId: coerceLayerId(v.layerId),
      status: coerceLayerStatus(v.status),
      summary: v.summary,
      durationSec: v.durationSec,
    }),
  );

const ReviewFindingSchema = z
  .object({
    id: z.string(),
    source: z.string().default("ai_review"),
    severity: z.string().default("important"),
    title: z.string().default(""),
    detail: z.string().default(""),
    evidence: z.string().default(""),
    bug_class: z.string().nullable().optional(),
    votes_for: z.number().default(0),
    votes_total: z.number().default(0),
    round_found: z.number().default(1),
    resolution: z.string().default("open"),
    resolution_note: z.string().nullable().optional(),
  })
  .transform(
    (v): ReviewFinding => ({
      id: v.id,
      source: coerceSource(v.source),
      severity: coerceSeverity(v.severity),
      title: v.title,
      detail: v.detail,
      evidence: v.evidence,
      bugClass: v.bug_class ?? undefined,
      votesFor: v.votes_for,
      votesTotal: v.votes_total,
      roundFound: v.round_found,
      resolution: coerceResolution(v.resolution),
      resolutionNote: v.resolution_note ?? undefined,
    }),
  );

const ReviewApprovalSchema = z
  .object({
    id: z.string(),
    approver_name: z.string().default(""),
    revision: z.number().default(1),
    approved_at: z.string().default(""),
    note: z.string().nullable().optional(),
  })
  .transform(
    (v): HumanApprovalRecord => ({
      id: v.id,
      approverName: v.approver_name,
      revision: v.revision,
      approvedAt: v.approved_at,
      note: v.note ?? undefined,
    }),
  );

export const ReviewItemSchema = z
  .object({
    id: z.string(),
    workflow_id: z.string().default(""),
    identifier: z.string().default(""),
    title: z.string().default(""),
    summary: z.string().default(""),
    domain: z.string().default("code"),
    author_name: z.string().default(""),
    author_type: z.string().default("agent"),
    owner_name: z.string().default(""),
    trusted_author: z.boolean().default(true),
    behind_feature_flag: z.boolean().default(false),
    changed_paths: z.array(z.string()).default([]),
    pr_url: z.string().nullable().optional(),
    source_issue_id: z.string().nullable().optional(),
    ai_review_issue_id: z.string().nullable().optional(),
    ai_review_task_id: z.string().nullable().optional(),
    test_issue_id: z.string().nullable().optional(),
    test_task_id: z.string().nullable().optional(),
    rollback_issue_id: z.string().nullable().optional(),
    revision: z.number().default(1),
    round: z.number().default(1),
    status: z.string().default("in_review"),
    layer_results: z.array(ReviewLayerRunResultSchema).default([]),
    findings: z.array(ReviewFindingSchema).default([]),
    human_approvals: z.array(ReviewApprovalSchema).default([]),
    human_wait_minutes: z.number().default(0),
    caused_incident: z.boolean().default(false),
    created_at: z.string().default(""),
    updated_at: z.string().default(""),
  })
  .transform(
    (v): ReviewItem => ({
      id: v.id,
      workflowId: v.workflow_id,
      identifier: v.identifier,
      title: v.title,
      summary: v.summary,
      domain: coerceDomain(v.domain),
      authorName: v.author_name,
      authorType: (v.author_type === "human" ? "human" : "agent") as ReviewAuthorType,
      ownerName: v.owner_name,
      trustedAuthor: v.trusted_author,
      behindFeatureFlag: v.behind_feature_flag,
      changedPaths: v.changed_paths,
      prUrl: v.pr_url ?? null,
      sourceIssueId: v.source_issue_id ?? null,
      aiReviewIssueId: v.ai_review_issue_id ?? null,
      aiReviewTaskId: v.ai_review_task_id ?? null,
      testIssueId: v.test_issue_id ?? null,
      testTaskId: v.test_task_id ?? null,
      rollbackIssueId: v.rollback_issue_id ?? null,
      revision: v.revision,
      round: v.round,
      status: coerceItemStatus(v.status),
      layerResults: v.layer_results,
      findings: v.findings,
      humanApprovals: v.human_approvals,
      humanWaitMinutes: v.human_wait_minutes,
      causedIncident: v.caused_incident,
      createdAt: v.created_at,
      updatedAt: v.updated_at,
    }),
  );

export const ReviewEvalCaseSchema = z
  .object({
    id: z.string(),
    workflow_id: z.string().default(""),
    title: z.string().default(""),
    source_ref: z.string().default(""),
    domain: z.string().default("code"),
    expected_layer: z.string().default("ai_review"),
    min_depth_required: z.string().default("standard"),
    requires_security_layer: z.boolean().default(false),
    requires_evidence_rule: z.boolean().default(true),
    verified_by: z.string().default(""),
    last_passed: z.boolean().default(false),
    created_at: z.string().default(""),
  })
  .transform(
    (v): ReviewEvalCase => ({
      id: v.id,
      workflowId: v.workflow_id,
      title: v.title,
      sourceRef: v.source_ref,
      domain: coerceDomain(v.domain),
      expectedLayer: (
        ["ai_review", "security_review", "required_checks", "verification"].includes(
          v.expected_layer,
        )
          ? v.expected_layer
          : "ai_review"
      ) as ReviewEvalCase["expectedLayer"],
      minDepthRequired: coerceDepth(v.min_depth_required),
      requiresSecurityLayer: v.requires_security_layer,
      requiresEvidenceRule: v.requires_evidence_rule,
      verifiedBy: v.verified_by,
      lastPassed: v.last_passed,
      createdAt: v.created_at,
    }),
  );

export const ReviewEvalRunSchema = z
  .object({
    id: z.string(),
    workflow_id: z.string().default(""),
    ran_at: z.string().default(""),
    passed: z.number().default(0),
    total: z.number().default(0),
    score_pct: z.number().default(100),
    depth_snapshot: z.string().default("standard"),
  })
  .transform(
    (v): ReviewEvalRun => ({
      id: v.id,
      workflowId: v.workflow_id,
      ranAt: v.ran_at,
      passed: v.passed,
      total: v.total,
      scorePct: v.score_pct,
      depthSnapshot: coerceDepth(v.depth_snapshot),
    }),
  );

export const ReviewWorkspaceDataSchema = z
  .object({
    workflows: z.array(ReviewWorkflowSchema).default([]),
    items: z.array(ReviewItemSchema).default([]),
    eval_cases: z.array(ReviewEvalCaseSchema).default([]),
    eval_runs: z.array(ReviewEvalRunSchema).default([]),
    builtin_agents: z
      .object({
        code_review_expert: ReviewBuiltinAgentSummarySchema.optional(),
        browser_tester: ReviewBuiltinAgentSummarySchema.optional(),
      })
      .optional(),
  })
  .transform(
    (v): ReviewWorkspaceData => ({
      workflows: v.workflows,
      items: v.items,
      evalCases: v.eval_cases,
      evalRuns: v.eval_runs,
      builtinAgents: {
        codeReviewExpert: v.builtin_agents?.code_review_expert?.id
          ? v.builtin_agents.code_review_expert
          : null,
        browserTester: v.builtin_agents?.browser_tester?.id
          ? v.builtin_agents.browser_tester
          : null,
      },
    }),
  );

export const EMPTY_REVIEW_WORKSPACE_DATA: ReviewWorkspaceData = {
  workflows: [],
  items: [],
  evalCases: [],
  evalRuns: [],
  builtinAgents: {
    codeReviewExpert: null,
    browserTester: null,
  },
};

export const IssueReviewsDataSchema = z
  .object({
    workflow: ReviewWorkflowSchema.nullable().optional(),
    items: z.array(ReviewItemSchema).default([]),
    builtin_agents: z
      .object({
        code_review_expert: ReviewBuiltinAgentSummarySchema.optional(),
        browser_tester: ReviewBuiltinAgentSummarySchema.optional(),
      })
      .optional(),
  })
  .transform(
    (v): IssueReviewsData => ({
      workflow: v.workflow ?? null,
      items: v.items,
      builtinAgents: {
        codeReviewExpert: v.builtin_agents?.code_review_expert?.id
          ? v.builtin_agents.code_review_expert
          : null,
        browserTester: v.builtin_agents?.browser_tester?.id
          ? v.builtin_agents.browser_tester
          : null,
      },
    }),
  );

export const EMPTY_ISSUE_REVIEWS_DATA: IssueReviewsData = {
  workflow: null,
  items: [],
  builtinAgents: {
    codeReviewExpert: null,
    browserTester: null,
  },
};

export const EMPTY_REVIEW_WORKFLOW: ReviewWorkflow = {
  id: "",
  name: "",
  description: "",
  domain: "code",
  status: "active",
  layers: [],
  aiReview: {
    depth: "standard",
    parallelReviewers: 3,
    verifierQuorum: 3,
    verifierTotal: 4,
    dropStyleNits: true,
    requireEvidence: true,
  },
  riskPolicy: DEFAULT_RISK_POLICY,
  convergence: {
    maxRounds: 3,
    diffOnlyAfterRound: 1,
    flagClassOfBug: true,
    noRepeatFindings: true,
    nightlySweepEnabled: false,
  },
  contextRules: {
    contextDocPath: "REVIEW.md",
    failureDefinition: "",
    guidelines: "",
    skipPatterns: [],
  },
  rollout: {
    mergeQueue: true,
    internalDogfoodingFlag: true,
    gradualChannelRelease: true,
    oneStepRollback: true,
    circuitBreakerRevertThresholdPct: 5,
    circuitBreakerIncidentLimit: 2,
  },
  createdAt: "",
  updatedAt: "",
};

export const EMPTY_REVIEW_ITEM: ReviewItem = {
  id: "",
  workflowId: "",
  identifier: "",
  title: "",
  summary: "",
  domain: "code",
  authorName: "",
  authorType: "agent",
  ownerName: "",
  trustedAuthor: true,
  behindFeatureFlag: false,
  changedPaths: [],
  revision: 1,
  round: 1,
  status: "in_review",
  layerResults: [],
  findings: [],
  humanApprovals: [],
  humanWaitMinutes: 0,
  causedIncident: false,
  createdAt: "",
  updatedAt: "",
};

export const EMPTY_REVIEW_EVAL_CASE: ReviewEvalCase = {
  id: "",
  workflowId: "",
  title: "",
  sourceRef: "",
  domain: "code",
  expectedLayer: "ai_review",
  minDepthRequired: "standard",
  requiresSecurityLayer: false,
  requiresEvidenceRule: true,
  verifiedBy: "",
  lastPassed: false,
  createdAt: "",
};

export const EMPTY_REVIEW_EVAL_RUN: ReviewEvalRun = {
  id: "",
  workflowId: "",
  ranAt: "",
  passed: 0,
  total: 0,
  scorePct: 100,
  depthSnapshot: "standard",
};
