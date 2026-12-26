package service

import (
	"testing"
)

func TestProtectedReviewAgentSystemKeys(t *testing.T) {
	if !IsProtectedReviewAgentSystemKey(CodeReviewExpertSystemKey) {
		t.Fatalf("expected %q to be protected", CodeReviewExpertSystemKey)
	}
	if !IsProtectedReviewAgentSystemKey(BrowserTestAgentSystemKey) {
		t.Fatalf("expected %q to be protected", BrowserTestAgentSystemKey)
	}
	if IsProtectedReviewAgentSystemKey(MikaSystemKey) {
		t.Fatalf("expected %q not to be a protected review agent key", MikaSystemKey)
	}
	if IsProtectedReviewAgentSystemKey("") {
		t.Fatalf("expected empty key not to be protected")
	}
}

func TestParseFindingsFromAgentOutput(t *testing.T) {
	cfg := ReviewAiConfig{
		Depth:          "standard",
		VerifierQuorum: 3,
		VerifierTotal:  4,
	}

	raw := `Summary of review:
- [IMPORTANT] Missing workspace_id filter | server/internal/handler/review.go:210 | Query does not scope by workspace_id
* [SECURITY] Unvalidated redirect target | packages/views/auth/login.tsx:45 | Open redirect possible
[NIT] Variable naming | server/internal/service/review.go:12 | Prefer clearer name
[PRE_EXISTING] Legacy timeout | server/internal/service/task.go:88 | Existing hard-coded timeout
`

	findings := parseFindingsFromAgentOutput(raw, true, cfg)
	if len(findings) != 4 {
		t.Fatalf("expected 4 parsed findings, got %d", len(findings))
	}

	if findings[0].source != "ai_review" || findings[0].severity != "important" || findings[0].evidence != "server/internal/handler/review.go:210" {
		t.Fatalf("unexpected finding[0]: %+v", findings[0])
	}
	if findings[1].source != "security_review" || findings[1].severity != "important" {
		t.Fatalf("unexpected finding[1]: %+v", findings[1])
	}
	if findings[2].severity != "nit" {
		t.Fatalf("unexpected finding[2]: %+v", findings[2])
	}
	if findings[3].severity != "pre_existing" {
		t.Fatalf("unexpected finding[3]: %+v", findings[3])
	}

	clean := parseFindingsFromAgentOutput("审核通过，未发现阻断问题。", true, cfg)
	if len(clean) != 0 {
		t.Fatalf("expected 0 findings on clean output, got %d", len(clean))
	}
}

func TestClassifyRiskServer(t *testing.T) {
	policy := ReviewRiskPolicy{
		Tiers: map[string]ReviewRiskTierRule{
			"low":    {Tier: "low", RequiredHumanApprovals: 0},
			"medium": {Tier: "medium", RequiredHumanApprovals: 1},
			"high":   {Tier: "high", RequiredHumanApprovals: 2},
		},
		TrustedAuthorsOnlyForLightPaths: true,
		BotNeverReplacesHuman:           true,
		DismissApprovalsOnNewRevision:   true,
		SensitivePatterns:               []string{"server/internal/auth/**", "server/migrations/**"},
	}

	// Sensitive path escalates to high -> 2 humans.
	tier, humans := classifyRiskServer([]string{"server/internal/auth/jwt.go"}, false, true, "code", false, policy)
	if tier != "high" || humans != 2 {
		t.Fatalf("sensitive path: got tier=%s humans=%d, want high/2", tier, humans)
	}

	// Trusted author behind feature flag -> low -> 0 humans.
	tier, humans = classifyRiskServer([]string{"packages/views/reviews/foo.tsx"}, true, true, "code", false, policy)
	if tier != "low" || humans != 0 {
		t.Fatalf("trusted feature-flag change: got tier=%s humans=%d, want low/0", tier, humans)
	}

	// Untrusted author cannot take 0-human light path.
	_, humans = classifyRiskServer([]string{"packages/views/reviews/foo.tsx"}, true, false, "code", false, policy)
	if humans < 1 {
		t.Fatalf("untrusted author: got humans=%d, want >=1", humans)
	}
}
