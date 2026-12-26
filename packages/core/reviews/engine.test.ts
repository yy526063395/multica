// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  classifyRiskTier,
  computeGuardrailMetrics,
  createSeedEvalCases,
  createSeedReviewItems,
  createSeedWorkflows,
  evaluateApprovalGate,
  evaluateEvalCase,
  matchPathPattern,
  type ReviewItem,
  type ReviewWorkflow,
} from "./index";

function baseWorkflow(): ReviewWorkflow {
  return createSeedWorkflows()[0]!;
}

function makeItem(overrides: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: "rev-test",
    workflowId: "wf-code-pr-default",
    identifier: "REV-999",
    title: "Test change",
    summary: "Test summary",
    domain: "code",
    authorName: "Builder Agent",
    authorType: "agent",
    ownerName: "Lin Wei",
    trustedAuthor: true,
    behindFeatureFlag: false,
    changedPaths: ["packages/core/foo.ts"],
    revision: 1,
    round: 1,
    status: "in_review",
    layerResults: [],
    findings: [],
    humanApprovals: [],
    humanWaitMinutes: 5,
    causedIncident: false,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("matchPathPattern", () => {
  it("matches globstar prefixes and single-segment wildcards", () => {
    expect(matchPathPattern("auth/session_refresh.go", "auth/**")).toBe(true);
    expect(matchPathPattern(".github/workflows/ci.yml", ".github/workflows/**")).toBe(true);
    expect(matchPathPattern("packages/views/button.tsx", "auth/**")).toBe(false);
    expect(matchPathPattern("deploy/prod/router.yaml", "deploy/prod/*.yaml")).toBe(true);
  });
});

describe("classifyRiskTier", () => {
  it("routes trusted feature-flagged additive changes to Low Risk with 0 human approvals", () => {
    const wf = baseWorkflow();
    const res = classifyRiskTier(
      makeItem({ behindFeatureFlag: true, trustedAuthor: true }),
      wf,
    );
    expect(res.tier).toBe("low");
    expect(res.requiredHumanApprovals).toBe(0);
    expect(res.reasons).toContain("behind_feature_flag");
  });

  it("requires at least 1 human approval for untrusted authors even on Low Risk changes", () => {
    const wf = baseWorkflow();
    const res = classifyRiskTier(
      makeItem({ behindFeatureFlag: true, trustedAuthor: false }),
      wf,
    );
    expect(res.tier).toBe("low");
    expect(res.requiredHumanApprovals).toBe(1);
    expect(res.reasons).toContain("untrusted_author");
  });

  it("escalates sensitive paths to High Risk with 2 human approvals", () => {
    const wf = baseWorkflow();
    const res = classifyRiskTier(
      makeItem({
        behindFeatureFlag: true,
        changedPaths: ["auth/token_verifier.go"],
      }),
      wf,
    );
    expect(res.tier).toBe("high");
    expect(res.requiredHumanApprovals).toBe(2);
    expect(res.matchedSensitivePaths).toEqual(["auth/token_verifier.go"]);
  });

  it("triggers second-classifier escalation when a flagged change touches more than 3 files", () => {
    const wf = baseWorkflow();
    const res = classifyRiskTier(
      makeItem({
        behindFeatureFlag: true,
        changedPaths: ["a.ts", "b.ts", "c.ts", "d.ts"],
      }),
      wf,
    );
    expect(res.tier).toBe("medium");
    expect(res.escalatedBySecondClassifier).toBe(true);
    expect(res.requiredHumanApprovals).toBe(1);
  });
});

describe("evaluateApprovalGate", () => {
  it("blocks shipping while open important or security findings remain", () => {
    const wf = baseWorkflow();
    const item = makeItem({
      behindFeatureFlag: true,
      findings: [
        {
          id: "f-1",
          source: "security_review",
          severity: "important",
          title: "Missing tenant guard",
          detail: "Add workspace check.",
          evidence: "server/handler.go:40",
          votesFor: 4,
          votesTotal: 4,
          roundFound: 1,
          resolution: "open",
        },
      ],
    });
    const gate = evaluateApprovalGate(item, wf);
    expect(gate.canShip).toBe(false);
    expect(gate.blockers).toContain("open_security_findings");
  });

  it("dismisses prior approvals when a new revision lands", () => {
    const wf = baseWorkflow();
    const item = makeItem({
      revision: 2,
      humanApprovals: [
        {
          id: "app-1",
          approverName: "Lin Wei",
          revision: 1,
          approvedAt: "2026-12-20T01:00:00.000Z",
        },
      ],
    });
    const gate = evaluateApprovalGate(item, wf);
    expect(gate.validHumanApprovals).toBe(0);
    expect(gate.canShip).toBe(false);
    expect(gate.blockers).toContain("missing_human_approvals");
  });

  it("flags round-cap escalation when automated rounds exceed maxRounds without human approval", () => {
    const wf = baseWorkflow();
    const item = makeItem({
      behindFeatureFlag: true,
      round: wf.convergence.maxRounds + 1,
    });
    const gate = evaluateApprovalGate(item, wf);
    expect(gate.roundCapExceeded).toBe(true);
    expect(gate.diffOnlyActive).toBe(true);
    expect(gate.blockers).toContain("round_cap_escalated");
    expect(gate.canShip).toBe(false);
  });
});

describe("computeGuardrailMetrics & evaluateEvalCase", () => {
  it("computes revert guardrail, convergence stats, and circuit breaker state", () => {
    const wf = baseWorkflow();
    const items = createSeedReviewItems();
    const metrics = computeGuardrailMetrics(items, wf);

    expect(metrics.totalItems).toBe(5);
    expect(metrics.shippedCount).toBe(1);
    expect(metrics.revertedCount).toBe(1);
    expect(metrics.revertRatePct).toBe(50);
    expect(metrics.circuitBreakerTripped).toBe(true);
    expect(metrics.noise.fixed).toBeGreaterThan(0);
  });

  it("scores incident eval cases against review depth and security layer", () => {
    const wf = baseWorkflow();
    const cases = createSeedEvalCases().filter((c) => c.workflowId === wf.id);
    const deepCase = cases.find((c) => c.minDepthRequired === "deep")!;

    expect(evaluateEvalCase(deepCase, wf)).toBe(false);

    const upgraded: ReviewWorkflow = {
      ...wf,
      aiReview: { ...wf.aiReview, depth: "deep" },
    };
    expect(evaluateEvalCase(deepCase, upgraded)).toBe(true);
  });
});
