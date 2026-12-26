import type {
  ApprovalBlockerCode,
  ApprovalGateResult,
  LayerRunResult,
  NoiseBreakdown,
  ReviewDepth,
  ReviewEvalCase,
  ReviewFinding,
  ReviewGuardrailMetrics,
  ReviewItem,
  ReviewWorkflow,
  RiskClassificationResult,
  RiskReasonCode,
  RiskTier,
} from "./types";

const DEPTH_RANK: Record<ReviewDepth, number> = {
  quick: 1,
  standard: 2,
  deep: 3,
};

const TIER_RANK: Record<RiskTier, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

/**
 * Matches a changed path against a glob-like sensitive pattern.
 * Supports `**` (any segments), `*` (single segment), and exact prefix/equality.
 */
export function matchPathPattern(path: string, pattern: string): boolean {
  const normalizedPath = path.trim().replace(/^\/+/, "");
  const normalizedPattern = pattern.trim().replace(/^\/+/, "");
  if (!normalizedPath || !normalizedPattern) return false;

  const escaped = normalizedPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__GLOBSTAR__/g, ".*");

  const re = new RegExp(`^${escaped}$`, "i");
  return re.test(normalizedPath);
}

export function findMatchedSensitivePaths(
  changedPaths: string[],
  sensitivePatterns: string[],
): string[] {
  const matched: string[] = [];
  for (const filePath of changedPaths) {
    if (sensitivePatterns.some((pattern) => matchPathPattern(filePath, pattern))) {
      matched.push(filePath);
    }
  }
  return matched;
}

/**
 * Classifies a review item's risk tier based on the change itself (not the author),
 * then applies sensitive-path floors, trusted-author light-path restrictions, and
 * optional second-classifier escalation.
 */
export function classifyRiskTier(
  item: Pick<
    ReviewItem,
    "changedPaths" | "behindFeatureFlag" | "trustedAuthor" | "domain" | "findings"
  >,
  workflow: ReviewWorkflow,
): RiskClassificationResult {
  const { riskPolicy } = workflow;
  const matchedSensitivePaths = findMatchedSensitivePaths(
    item.changedPaths,
    riskPolicy.sensitivePatterns,
  );
  const reasons: RiskReasonCode[] = [];

  let tier: RiskTier = "medium";

  const isSmallDocOrCopy =
    item.domain === "docs" &&
    item.changedPaths.length <= 2 &&
    matchedSensitivePaths.length === 0;

  if (matchedSensitivePaths.length > 0) {
    tier = "high";
    reasons.push("sensitive_path");
  } else if (item.changedPaths.length >= 8) {
    tier = "high";
    reasons.push("high_blast_radius");
  } else if (item.behindFeatureFlag) {
    tier = "low";
    reasons.push("behind_feature_flag");
  } else if (isSmallDocOrCopy) {
    tier = "low";
    reasons.push("additive_low_risk");
  } else {
    tier = "medium";
    reasons.push("standard_change");
  }

  // Second classifier: can escalate a Low change to Medium if it carries open
  // security findings or touches more than 3 files despite a feature flag.
  let escalatedBySecondClassifier = false;
  if (
    riskPolicy.secondClassifierEscalation &&
    tier === "low" &&
    (item.changedPaths.length > 3 ||
      item.findings.some((f) => f.source === "security_review" && f.resolution === "open"))
  ) {
    tier = "medium";
    escalatedBySecondClassifier = true;
    reasons.push("second_classifier_escalation");
  }

  let requiredHumanApprovals = riskPolicy.tiers[tier].requiredHumanApprovals;

  // Trusted-author rule: untrusted authors do not get 0-human paths.
  if (
    riskPolicy.trustedAuthorsOnlyForLightPaths &&
    !item.trustedAuthor &&
    requiredHumanApprovals < 1
  ) {
    requiredHumanApprovals = 1;
    reasons.push("untrusted_author");
  }

  return {
    tier,
    requiredHumanApprovals,
    matchedSensitivePaths,
    escalatedBySecondClassifier,
    reasons,
  };
}

/**
 * Evaluates whether a review item satisfies every enabled blocking layer,
 * convergence cap, and human-approval requirement.
 */
export function evaluateApprovalGate(
  item: ReviewItem,
  workflow: ReviewWorkflow,
): ApprovalGateResult {
  const risk = classifyRiskTier(item, workflow);
  const blockers: ApprovalBlockerCode[] = [];

  const requiredChecksLayer = workflow.layers.find((l) => l.id === "required_checks");
  const requiredChecksResult = item.layerResults.find(
    (r) => r.layerId === "required_checks",
  );
  if (
    requiredChecksLayer?.enabled &&
    requiredChecksLayer.blocking &&
    requiredChecksResult?.status === "failed"
  ) {
    blockers.push("required_checks_failed");
  }

  const aiLayer = workflow.layers.find((l) => l.id === "ai_review");
  const securityLayer = workflow.layers.find((l) => l.id === "security_review");
  const humanLayer = workflow.layers.find((l) => l.id === "human_approval");

  const openSecurityFindings = item.findings.filter(
    (f) => f.source === "security_review" && f.resolution === "open",
  ).length;

  const openImportantFindings = item.findings.filter(
    (f) =>
      f.source !== "security_review" &&
      f.severity === "important" &&
      f.resolution === "open",
  ).length;

  if (aiLayer?.enabled && aiLayer.blocking && openImportantFindings > 0) {
    blockers.push("open_important_findings");
  }

  if (securityLayer?.enabled && securityLayer.blocking && openSecurityFindings > 0) {
    blockers.push("open_security_findings");
  }

  // Only approvals matching the current revision count when dismissApprovalsOnNewRevision is enabled.
  const validApprovers = new Set(
    item.humanApprovals
      .filter((approval) =>
        workflow.riskPolicy.dismissApprovalsOnNewRevision
          ? approval.revision === item.revision
          : true,
      )
      .map((approval) => approval.approverName),
  );
  const validHumanApprovals = validApprovers.size;

  const requiredHumans = humanLayer?.enabled ? risk.requiredHumanApprovals : 0;
  if (validHumanApprovals < requiredHumans) {
    blockers.push("missing_human_approvals");
  }

  const roundCapExceeded = item.round > workflow.convergence.maxRounds;
  const diffOnlyActive = item.round >= workflow.convergence.diffOnlyAfterRound;

  if (roundCapExceeded && validHumanApprovals === 0) {
    blockers.push("round_cap_escalated");
  }

  return {
    canShip: blockers.length === 0,
    risk,
    validHumanApprovals,
    openBlockingFindings: openImportantFindings + openSecurityFindings,
    openSecurityFindings,
    roundCapExceeded,
    diffOnlyActive,
    blockers,
  };
}

/**
 * Recomputes a review item's layer statuses and top-level status from its
 * current findings, approvals, and workflow configuration.
 */
export function deriveItemStatusAndLayers(
  item: ReviewItem,
  workflow: ReviewWorkflow,
): { status: ReviewItem["status"]; layerResults: LayerRunResult[] } {
  if (item.status === "shipped" || item.status === "reverted") {
    return { status: item.status, layerResults: item.layerResults };
  }

  const gate = evaluateApprovalGate(item, workflow);
  const existingById = new Map(item.layerResults.map((r) => [r.layerId, r]));

  const layerResults: LayerRunResult[] = workflow.layers.map((layer) => {
    const prev = existingById.get(layer.id);
    if (!layer.enabled) {
      return {
        layerId: layer.id,
        status: "skipped",
        summary: "Layer disabled in workflow",
      };
    }

    switch (layer.id) {
      case "verification":
        return (
          prev ?? {
            layerId: "verification",
            status: "passed",
            summary: "Pre-submit verification passed",
            durationSec: 18,
          }
        );
      case "required_checks":
        return (
          prev ?? {
            layerId: "required_checks",
            status: "passed",
            summary: "Deterministic checks passed",
            durationSec: 60,
          }
        );
      case "ai_review": {
        const openAiImportant = item.findings.filter(
          (f) =>
            f.source === "ai_review" &&
            f.severity === "important" &&
            f.resolution === "open",
        ).length;
        return {
          layerId: "ai_review",
          status: openAiImportant > 0 ? "failed" : "passed",
          summary:
            openAiImportant > 0
              ? `${openAiImportant} verified finding(s) open (round ${item.round}/${workflow.convergence.maxRounds})`
              : `Clean on round ${item.round}${gate.diffOnlyActive ? " (diff-only)" : ""}`,
          durationSec: prev?.durationSec ?? 28,
        };
      }
      case "security_review": {
        const openSec = gate.openSecurityFindings;
        return {
          layerId: "security_review",
          status: openSec > 0 ? "failed" : "passed",
          summary:
            openSec > 0
              ? `${openSec} blocking security finding(s) open`
              : "No blocking security findings",
          durationSec: prev?.durationSec ?? 20,
        };
      }
      case "human_approval": {
        const needed = gate.risk.requiredHumanApprovals;
        if (gate.roundCapExceeded && gate.validHumanApprovals === 0) {
          return {
            layerId: "human_approval",
            status: "waiting_human",
            summary: `Round cap (${workflow.convergence.maxRounds}) reached: human rethink required`,
          };
        }
        if (needed === 0) {
          return {
            layerId: "human_approval",
            status: "passed",
            summary: "Low risk: automated checks sufficient",
          };
        }
        if (gate.validHumanApprovals >= needed) {
          return {
            layerId: "human_approval",
            status: "passed",
            summary: `${gate.validHumanApprovals}/${needed} human approval(s) verified on rev ${item.revision}`,
          };
        }
        return {
          layerId: "human_approval",
          status: "waiting_human",
          summary: `${gate.validHumanApprovals}/${needed} human approval(s) recorded`,
        };
      }
      case "rollout_recovery":
        return {
          layerId: "rollout_recovery",
          status: gate.canShip ? "passed" : "skipped",
          summary: gate.canShip
            ? "Ready for staged rollout & fast rollback"
            : "Waiting on upstream gates",
        };
    }
  });

  let status: ReviewItem["status"] = "ready";
  if (
    gate.blockers.includes("required_checks_failed") ||
    gate.blockers.includes("open_important_findings") ||
    gate.blockers.includes("open_security_findings")
  ) {
    status = "blocked";
  } else if (
    gate.blockers.includes("missing_human_approvals") ||
    gate.blockers.includes("round_cap_escalated")
  ) {
    status = "needs_human";
  }

  return { status, layerResults };
}

/**
 * Generates realistic automated findings for a newly submitted item based on
 * the workflow's enabled layers, verifier quorum, and changed paths.
 */
export function generateInitialFindings(
  itemId: string,
  changedPaths: string[],
  workflow: ReviewWorkflow,
): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const primaryPath = changedPaths[0] ?? "src/index.ts";
  const matchedSensitive = findMatchedSensitivePaths(
    changedPaths,
    workflow.riskPolicy.sensitivePatterns,
  );
  const aiLayer = workflow.layers.find((l) => l.id === "ai_review");
  const secLayer = workflow.layers.find((l) => l.id === "security_review");
  const quorum = workflow.aiReview.verifierQuorum;
  const total = workflow.aiReview.verifierTotal;

  if (secLayer?.enabled && matchedSensitive.length > 0) {
    findings.push({
      id: `${itemId}-sec-1`,
      source: "security_review",
      severity: "important",
      title: `Verify authorization boundary and rollback safety in ${matchedSensitive[0]}`,
      detail:
        "Sensitive path touched; confirm caller permission checks run before state mutation and document one-step revert procedure.",
      evidence: `${matchedSensitive[0]}:1`,
      bugClass: "sensitive-path-boundary",
      votesFor: total,
      votesTotal: total,
      roundFound: 1,
      resolution: "open",
    });
  }

  if (aiLayer?.enabled && (changedPaths.length > 2 || workflow.aiReview.depth === "deep")) {
    findings.push({
      id: `${itemId}-ai-1`,
      source: "ai_review",
      severity: "important",
      title: "Confirm edge-case error handling and state rollback across updated paths",
      detail:
        "Parallel reviewers detected multi-file state coordination. Verify failure mid-flight leaves no partial state behind.",
      evidence: `${primaryPath}:42`,
      bugClass: "partial-state-failure",
      votesFor: quorum,
      votesTotal: total,
      roundFound: 1,
      resolution: "open",
    });
  }

  if (aiLayer?.enabled && !workflow.aiReview.dropStyleNits) {
    findings.push({
      id: `${itemId}-ai-nit-1`,
      source: "ai_review",
      severity: "nit",
      title: "Consider extracting shared helper for repeated formatting logic",
      detail: "Optional readability improvement kept because style-nit filtering is off.",
      evidence: `${primaryPath}:12`,
      votesFor: quorum,
      votesTotal: total,
      roundFound: 1,
      resolution: "open",
    });
  }

  return findings;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? 0;
}

/**
 * Computes Anthropic-style guardrail metrics:
 * - Human attention cost (median/P95 approvals, wait time, zero-human share)
 * - Convergence health (1-round pass %, 5+ rounds %, mean rounds to pass)
 * - Safety guardrail (revert rate, incidents, circuit breaker state)
 * - Reviewer signal-to-noise breakdown
 */
export function computeGuardrailMetrics(
  items: ReviewItem[],
  workflow: ReviewWorkflow,
): ReviewGuardrailMetrics {
  const wfItems = items.filter((item) => item.workflowId === workflow.id);
  const shipped = wfItems.filter((item) => item.status === "shipped");
  const reverted = wfItems.filter((item) => item.status === "reverted");
  const landed = [...shipped, ...reverted];
  const incidentCount = wfItems.filter((item) => item.causedIncident).length;

  const revertRatePct =
    landed.length > 0 ? Math.round((reverted.length / landed.length) * 1000) / 10 : 0;

  const approvalCounts = wfItems
    .map((item) => item.humanApprovals.length)
    .sort((a, b) => a - b);
  const medianHumanApprovals = percentile(approvalCounts, 50);
  const p95HumanApprovals = percentile(approvalCounts, 95);

  const avgHumanWaitMinutes =
    wfItems.length > 0
      ? Math.round(
          wfItems.reduce((sum, item) => sum + item.humanWaitMinutes, 0) / wfItems.length,
        )
      : 0;

  const zeroHumanShipped = shipped.filter((item) => item.humanApprovals.length === 0).length;
  const zeroHumanShipRatePct =
    shipped.length > 0 ? Math.round((zeroHumanShipped / shipped.length) * 100) : 0;

  const firstRoundPassCount = wfItems.filter(
    (item) =>
      item.round <= 1 &&
      (item.status === "ready" || item.status === "shipped" || item.status === "needs_human"),
  ).length;
  const firstRoundPassRatePct =
    wfItems.length > 0 ? Math.round((firstRoundPassCount / wfItems.length) * 100) : 0;

  const fivePlusRoundCount = wfItems.filter((item) => item.round >= 5).length;
  const fivePlusRoundRatePct =
    wfItems.length > 0
      ? Math.round((fivePlusRoundCount / wfItems.length) * 1000) / 10
      : 0;

  const meanRoundsToPass =
    wfItems.length > 0
      ? Math.round(
          (wfItems.reduce((sum, item) => sum + item.round, 0) / wfItems.length) * 100,
        ) / 100
      : 0;

  const allFindings = wfItems.flatMap((item) => item.findings);
  let fixed = 0;
  let resolvedWithReason = 0;
  let falsePositive = 0;
  let intentional = 0;
  let ignored = 0;

  for (const f of allFindings) {
    switch (f.resolution) {
      case "fixed":
        fixed++;
        break;
      case "resolved_with_reason":
        resolvedWithReason++;
        break;
      case "false_positive":
        falsePositive++;
        break;
      case "intentional":
        intentional++;
        break;
      case "ignored":
        ignored++;
        break;
      case "open":
        break;
    }
  }

  const answered = fixed + resolvedWithReason + falsePositive + intentional + ignored;
  const signalRatePct =
    answered > 0 ? Math.round(((fixed + resolvedWithReason) / answered) * 100) : 100;

  const noise: NoiseBreakdown = {
    fixed,
    resolvedWithReason,
    falsePositive,
    intentional,
    ignored,
    signalRatePct,
  };

  const circuitBreakerTripped =
    revertRatePct > workflow.rollout.circuitBreakerRevertThresholdPct ||
    incidentCount > workflow.rollout.circuitBreakerIncidentLimit;

  return {
    totalItems: wfItems.length,
    shippedCount: shipped.length,
    revertedCount: reverted.length,
    incidentCount,
    revertRatePct,
    medianHumanApprovals,
    p95HumanApprovals,
    avgHumanWaitMinutes,
    zeroHumanShipRatePct,
    firstRoundPassRatePct,
    fivePlusRoundRatePct,
    meanRoundsToPass,
    noise,
    circuitBreakerTripped,
  };
}

/**
 * Scores a workflow's current configuration against its incident eval set.
 * Each case passes when the required detection layer, review depth, and
 * evidence rules are active in the workflow.
 */
export function evaluateEvalCase(
  evalCase: ReviewEvalCase,
  workflow: ReviewWorkflow,
): boolean {
  const layer = workflow.layers.find((l) => l.id === evalCase.expectedLayer);
  if (!layer || !layer.enabled) return false;

  if (evalCase.requiresSecurityLayer) {
    const sec = workflow.layers.find((l) => l.id === "security_review");
    if (!sec?.enabled) return false;
  }

  if (evalCase.requiresEvidenceRule && !workflow.aiReview.requireEvidence) {
    return false;
  }

  if (
    evalCase.expectedLayer === "ai_review" &&
    DEPTH_RANK[workflow.aiReview.depth] < DEPTH_RANK[evalCase.minDepthRequired]
  ) {
    return false;
  }

  return true;
}

export function compareRiskTier(a: RiskTier, b: RiskTier): number {
  return TIER_RANK[a] - TIER_RANK[b];
}
