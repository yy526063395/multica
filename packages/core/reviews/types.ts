/**
 * Universal Review Workflow domain model.
 *
 * Generalized from multi-layered agent-scale code review (continuous automated
 * verification, deterministic checks, parallel multi-agent review with verifier
 * voting, independent security/policy review, risk-scaled human approval,
 * convergence controls, gradual rollout/fast rollback, and incident-driven
 * eval loops) so teams can govern code, docs, releases, design specs, or any
 * custom deliverable produced by humans and agents.
 */

export type ReviewDomain = "code" | "docs" | "release" | "design" | "custom";

export type ReviewWorkflowStatus = "active" | "paused";

export type ReviewDepth = "quick" | "standard" | "deep";

export type RiskTier = "low" | "medium" | "high";

export type ReviewLayerId =
  | "verification"
  | "required_checks"
  | "ai_review"
  | "security_review"
  | "human_approval"
  | "rollout_recovery";

export type ReviewLayerRole = "automated" | "human_scaled" | "recovery";

export interface ReviewLayerConfig {
  id: ReviewLayerId;
  role: ReviewLayerRole;
  enabled: boolean;
  blocking: boolean;
  /** Checks or responsibilities executed in this layer. */
  checks: string[];
}

export interface AiReviewConfig {
  depth: ReviewDepth;
  parallelReviewers: number;
  verifierQuorum: number;
  verifierTotal: number;
  dropStyleNits: boolean;
  requireEvidence: boolean;
}

export interface RiskTierRule {
  tier: RiskTier;
  requiredHumanApprovals: number;
  /** Short description of changes that belong to this tier. */
  criteria: string;
}

export interface RiskApprovalPolicy {
  tiers: Record<RiskTier, RiskTierRule>;
  /** Second classifier can escalate a change even when the primary tier is Low. */
  secondClassifierEscalation: boolean;
  /** Only trusted authors/maintainers qualify for 0-human or 1-human lighter paths. */
  trustedAuthorsOnlyForLightPaths: boolean;
  /** Hard invariant: an agent/bot approval never fills a required human slot. */
  botNeverReplacesHuman: boolean;
  /** Dismiss existing approvals whenever an untrusted revision or agent push lands. */
  dismissApprovalsOnNewRevision: boolean;
  /** Paths or scopes that always require at least one (or two) human approvals. */
  sensitivePatterns: string[];
}

export interface ConvergencePolicy {
  /** Maximum automated review-fix rounds before escalating to a human rethink. */
  maxRounds: number;
  /** After this round, re-review only the newly introduced diff. */
  diffOnlyAfterRound: number;
  /** Group recurring bugs by class so authors fix every instance at once. */
  flagClassOfBug: boolean;
  /** Suppress findings that were already raised or resolved in earlier rounds. */
  noRepeatFindings: boolean;
  /** Run periodic sweep over existing artifacts to catch pre-existing issues early. */
  nightlySweepEnabled: boolean;
}

export interface ReviewContextRules {
  /** Primary context file loaded into every review (e.g. CLAUDE.md, REVIEW.md). */
  contextDocPath: string;
  /** Domain-specific definition of failure (e.g. "it lies", "it misroutes"). */
  failureDefinition: string;
  /** Concise owner rules (REVIEW.md body). */
  guidelines: string;
  /** Paths or scopes skipped by automated reviewers. */
  skipPatterns: string[];
}

export interface RolloutRecoveryPolicy {
  mergeQueue: boolean;
  internalDogfoodingFlag: boolean;
  gradualChannelRelease: boolean;
  oneStepRollback: boolean;
  /** Circuit breaker trips when revert rate exceeds this percentage. */
  circuitBreakerRevertThresholdPct: number;
  /** Circuit breaker trips when escaped incidents exceed this count. */
  circuitBreakerIncidentLimit: number;
}

export interface ReviewBuiltinAgentSummary {
  id: string;
  name: string;
  systemKey: string;
  status: string;
  protected: boolean;
}

export interface ReviewWorkflow {
  id: string;
  workspaceId?: string;
  name: string;
  description: string;
  domain: ReviewDomain;
  status: ReviewWorkflowStatus;
  aiReviewerAgentId?: string | null;
  testAgentId?: string | null;
  webhookPath?: string;
  webhookUrl?: string;
  layers: ReviewLayerConfig[];
  aiReview: AiReviewConfig;
  riskPolicy: RiskApprovalPolicy;
  convergence: ConvergencePolicy;
  contextRules: ReviewContextRules;
  rollout: RolloutRecoveryPolicy;
  createdAt: string;
  updatedAt: string;
}

export type ReviewFindingSeverity = "important" | "nit" | "pre_existing";

export type ReviewFindingSource = "ai_review" | "security_review" | "verification";

export type ReviewFindingResolution =
  | "open"
  | "fixed"
  | "resolved_with_reason"
  | "false_positive"
  | "intentional"
  | "ignored";

export interface ReviewFinding {
  id: string;
  source: ReviewFindingSource;
  severity: ReviewFindingSeverity;
  title: string;
  detail: string;
  /** File path and line or artifact reference backing this finding. */
  evidence: string;
  /** Bug class tag so authors can fix every instance in one pass. */
  bugClass?: string;
  votesFor: number;
  votesTotal: number;
  roundFound: number;
  resolution: ReviewFindingResolution;
  resolutionNote?: string;
}

export type LayerRunStatus = "passed" | "failed" | "running" | "waiting_human" | "skipped";

export interface LayerRunResult {
  layerId: ReviewLayerId;
  status: LayerRunStatus;
  summary: string;
  durationSec?: number;
}

export interface HumanApprovalRecord {
  id: string;
  approverName: string;
  /** Revision number this approval applies to (dismissed when revision advances). */
  revision: number;
  approvedAt: string;
  note?: string;
}

export type ReviewItemStatus =
  | "in_review"
  | "needs_human"
  | "blocked"
  | "ready"
  | "shipped"
  | "reverted";

export type ReviewAuthorType = "agent" | "human";

export interface ReviewItem {
  id: string;
  workflowId: string;
  identifier: string;
  title: string;
  summary: string;
  domain: ReviewDomain;
  authorName: string;
  authorType: ReviewAuthorType;
  /** Person directing the agent (accountable owner). */
  ownerName: string;
  trustedAuthor: boolean;
  behindFeatureFlag: boolean;
  changedPaths: string[];
  prUrl?: string | null;
  sourceIssueId?: string | null;
  aiReviewIssueId?: string | null;
  aiReviewTaskId?: string | null;
  testIssueId?: string | null;
  testTaskId?: string | null;
  rollbackIssueId?: string | null;
  revision: number;
  round: number;
  status: ReviewItemStatus;
  layerResults: LayerRunResult[];
  findings: ReviewFinding[];
  humanApprovals: HumanApprovalRecord[];
  /** Human wait duration in minutes (for attention-saved telemetry). */
  humanWaitMinutes: number;
  /** Whether a post-ship incident was linked to this item. */
  causedIncident: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewEvalCase {
  id: string;
  workflowId: string;
  title: string;
  sourceRef: string;
  domain: ReviewDomain;
  expectedLayer: "ai_review" | "security_review" | "required_checks" | "verification";
  minDepthRequired: ReviewDepth;
  requiresSecurityLayer: boolean;
  requiresEvidenceRule: boolean;
  verifiedBy: string;
  lastPassed: boolean;
  createdAt: string;
}

export interface ReviewEvalRun {
  id: string;
  workflowId: string;
  ranAt: string;
  passed: number;
  total: number;
  scorePct: number;
  depthSnapshot: ReviewDepth;
}

export interface RiskClassificationResult {
  tier: RiskTier;
  requiredHumanApprovals: number;
  matchedSensitivePaths: string[];
  escalatedBySecondClassifier: boolean;
  reasons: RiskReasonCode[];
}

export type RiskReasonCode =
  | "sensitive_path"
  | "untrusted_author"
  | "second_classifier_escalation"
  | "behind_feature_flag"
  | "additive_low_risk"
  | "standard_change"
  | "high_blast_radius";

export type ApprovalBlockerCode =
  | "required_checks_failed"
  | "open_important_findings"
  | "open_security_findings"
  | "missing_human_approvals"
  | "round_cap_escalated";

export interface ApprovalGateResult {
  canShip: boolean;
  risk: RiskClassificationResult;
  validHumanApprovals: number;
  openBlockingFindings: number;
  openSecurityFindings: number;
  roundCapExceeded: boolean;
  diffOnlyActive: boolean;
  blockers: ApprovalBlockerCode[];
}

export interface NoiseBreakdown {
  fixed: number;
  resolvedWithReason: number;
  falsePositive: number;
  intentional: number;
  ignored: number;
  signalRatePct: number;
}

export interface ReviewGuardrailMetrics {
  totalItems: number;
  shippedCount: number;
  revertedCount: number;
  incidentCount: number;
  revertRatePct: number;
  medianHumanApprovals: number;
  p95HumanApprovals: number;
  avgHumanWaitMinutes: number;
  zeroHumanShipRatePct: number;
  firstRoundPassRatePct: number;
  fivePlusRoundRatePct: number;
  meanRoundsToPass: number;
  noise: NoiseBreakdown;
  circuitBreakerTripped: boolean;
}

export type ReviewTemplateId = "code_pr" | "docs_content" | "release_config" | "design_ui";

export interface ReviewWorkflowTemplate {
  id: ReviewTemplateId;
  domain: ReviewDomain;
  workflow: Omit<ReviewWorkflow, "id" | "createdAt" | "updatedAt">;
}

export interface ReviewWorkspaceData {
  workflows: ReviewWorkflow[];
  items: ReviewItem[];
  evalCases: ReviewEvalCase[];
  evalRuns: ReviewEvalRun[];
  builtinAgents: {
    codeReviewExpert: ReviewBuiltinAgentSummary | null;
    browserTester: ReviewBuiltinAgentSummary | null;
  };
}

export interface IssueReviewsData {
  workflow: ReviewWorkflow | null;
  items: ReviewItem[];
  builtinAgents: {
    codeReviewExpert: ReviewBuiltinAgentSummary | null;
    browserTester: ReviewBuiltinAgentSummary | null;
  };
}

export interface CreateReviewWorkflowRequest {
  name: string;
  description: string;
  domain: ReviewDomain;
  status?: ReviewWorkflowStatus;
  ai_reviewer_agent_id?: string | null;
  test_agent_id?: string | null;
  layers: ReviewLayerConfig[];
  ai_review: AiReviewConfig;
  risk_policy: RiskApprovalPolicy;
  convergence: ConvergencePolicy;
  context_rules: ReviewContextRules;
  rollout: RolloutRecoveryPolicy;
}

export type UpdateReviewWorkflowRequest = Partial<CreateReviewWorkflowRequest>;

export interface SubmitReviewItemRequest {
  workflow_id: string;
  title: string;
  summary: string;
  author_name: string;
  author_type: ReviewAuthorType;
  owner_name: string;
  trusted_author: boolean;
  behind_feature_flag: boolean;
  changed_paths: string[];
  pr_url?: string | null;
  source_issue_id?: string | null;
  dispatch_agents?: boolean;
}

export interface ResolveReviewFindingRequest {
  resolution: ReviewFindingResolution;
  resolution_note?: string;
}

export interface ApproveReviewItemRequest {
  approver_name?: string;
  note?: string;
}

export interface RollbackReviewItemRequest {
  add_to_eval_set: boolean;
}

export interface CreateReviewEvalCaseRequest {
  workflow_id: string;
  title: string;
  source_ref: string;
  expected_layer: ReviewEvalCase["expectedLayer"];
  min_depth_required: ReviewEvalCase["minDepthRequired"];
  verified_by: string;
}
