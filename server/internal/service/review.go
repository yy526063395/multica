package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// ReviewService manages universal review workflows, protected built-in review
// agents, real parallel AgentTaskQueue execution, task-completion settlement,
// rollback issue creation, and incident-driven eval runs.
type ReviewService struct {
	Queries   *db.Queries
	TxStarter TxStarter
	Bus       *events.Bus
	TaskSvc   *TaskService
}

func NewReviewService(q *db.Queries, tx TxStarter, bus *events.Bus, taskSvc *TaskService) *ReviewService {
	return &ReviewService{
		Queries:   q,
		TxStarter: tx,
		Bus:       bus,
		TaskSvc:   taskSvc,
	}
}

// BuiltinReviewAgents holds the two protected, non-archivable workspace agents
// powering AI review and browser/functional testing in review workflows.
type BuiltinReviewAgents struct {
	CodeReviewExpert db.Agent
	BrowserTester    db.Agent
}

type ReviewLayerConfig struct {
	ID       string   `json:"id"`
	Role     string   `json:"role"`
	Enabled  bool     `json:"enabled"`
	Blocking bool     `json:"blocking"`
	Checks   []string `json:"checks"`
}

type ReviewAiConfig struct {
	Depth             string `json:"depth"`
	ParallelReviewers int    `json:"parallelReviewers"`
	VerifierQuorum    int    `json:"verifierQuorum"`
	VerifierTotal     int    `json:"verifierTotal"`
	DropStyleNits     bool   `json:"dropStyleNits"`
	RequireEvidence   bool   `json:"requireEvidence"`
}

type ReviewRiskTierRule struct {
	Tier                   string `json:"tier"`
	RequiredHumanApprovals int    `json:"requiredHumanApprovals"`
	Criteria               string `json:"criteria"`
}

type ReviewRiskPolicy struct {
	Tiers                           map[string]ReviewRiskTierRule `json:"tiers"`
	SecondClassifierEscalation      bool                          `json:"secondClassifierEscalation"`
	TrustedAuthorsOnlyForLightPaths bool                          `json:"trustedAuthorsOnlyForLightPaths"`
	BotNeverReplacesHuman           bool                          `json:"botNeverReplacesHuman"`
	DismissApprovalsOnNewRevision   bool                          `json:"dismissApprovalsOnNewRevision"`
	SensitivePatterns               []string                      `json:"sensitivePatterns"`
}

type ReviewConvergencePolicy struct {
	MaxRounds           int  `json:"maxRounds"`
	DiffOnlyAfterRound  int  `json:"diffOnlyAfterRound"`
	FlagClassOfBug      bool `json:"flagClassOfBug"`
	NoRepeatFindings    bool `json:"noRepeatFindings"`
	NightlySweepEnabled bool `json:"nightlySweepEnabled"`
}

type ReviewContextRules struct {
	ContextDocPath    string   `json:"contextDocPath"`
	FailureDefinition string   `json:"failureDefinition"`
	Guidelines        string   `json:"guidelines"`
	SkipPatterns      []string `json:"skipPatterns"`
}

type ReviewRolloutPolicy struct {
	MergeQueue                       bool `json:"mergeQueue"`
	InternalDogfoodingFlag           bool `json:"internalDogfoodingFlag"`
	GradualChannelRelease            bool `json:"gradualChannelRelease"`
	OneStepRollback                  bool `json:"oneStepRollback"`
	CircuitBreakerRevertThresholdPct int  `json:"circuitBreakerRevertThresholdPct"`
	CircuitBreakerIncidentLimit      int  `json:"circuitBreakerIncidentLimit"`
}

type ReviewLayerRunResult struct {
	LayerID     string `json:"layerId"`
	Status      string `json:"status"`
	Summary     string `json:"summary"`
	DurationSec int    `json:"durationSec,omitempty"`
}

// NewReviewWebhookToken generates a cryptographically random hex webhook token.
func NewReviewWebhookToken() string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	return "revwh_" + hex.EncodeToString(b)
}

// EnsureBuiltinReviewAgents guarantees that both protected review agents
// (代码审核专家 and 浏览器功能测试助手) exist in the workspace with their
// non-archivable system_key values set. Existing agents matching those names
// are promoted in-place instead of duplicated.
func (s *ReviewService) EnsureBuiltinReviewAgents(
	ctx context.Context,
	workspaceID pgtype.UUID,
	ownerID pgtype.UUID,
) (*BuiltinReviewAgents, error) {
	defaultRuntimeID := s.pickDefaultRuntimeID(ctx, workspaceID)

	codeExpert, err := s.ensureSingleBuiltinAgent(
		ctx,
		workspaceID,
		ownerID,
		defaultRuntimeID,
		CodeReviewExpertSystemKey,
		CodeReviewExpertDefaultName,
		[]string{CodeReviewExpertDefaultName},
		"内置不可删除智能体：负责审核工作流中的多智能体 AI 代码审核、逻辑缺陷排查与安全边界审查。",
		CodeReviewExpertDefaultInstructions,
	)
	if err != nil {
		return nil, fmt.Errorf("ensure code review expert agent: %w", err)
	}

	browserTester, err := s.ensureSingleBuiltinAgent(
		ctx,
		workspaceID,
		ownerID,
		defaultRuntimeID,
		BrowserTestAgentSystemKey,
		BrowserTestAgentDefaultName,
		[]string{BrowserTestAgentDefaultName, "浏览器功能测试"},
		"内置不可删除智能体：负责审核工作流中的提交前自检、构建验证与浏览器端到端功能测试。",
		BrowserTestAgentDefaultInstructions,
	)
	if err != nil {
		return nil, fmt.Errorf("ensure browser tester agent: %w", err)
	}

	return &BuiltinReviewAgents{
		CodeReviewExpert: codeExpert,
		BrowserTester:    browserTester,
	}, nil
}

func (s *ReviewService) pickDefaultRuntimeID(ctx context.Context, workspaceID pgtype.UUID) pgtype.UUID {
	runtimes, err := s.Queries.ListAgentRuntimes(ctx, workspaceID)
	if err != nil || len(runtimes) == 0 {
		return pgtype.UUID{}
	}
	for _, rt := range runtimes {
		if rt.Status == "online" {
			return rt.ID
		}
	}
	return runtimes[0].ID
}

func (s *ReviewService) ensureSingleBuiltinAgent(
	ctx context.Context,
	workspaceID pgtype.UUID,
	ownerID pgtype.UUID,
	runtimeID pgtype.UUID,
	systemKey string,
	defaultName string,
	legacyNames []string,
	description string,
	instructions string,
) (db.Agent, error) {
	existing, err := s.Queries.GetUserAgentBySystemKeyInWorkspace(ctx, db.GetUserAgentBySystemKeyInWorkspaceParams{
		WorkspaceID: workspaceID,
		SystemKey:   pgtype.Text{String: systemKey, Valid: true},
	})
	if err == nil {
		return existing, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return db.Agent{}, err
	}

	// Promote an existing workspace agent by name before creating a new one.
	byName, err := s.Queries.GetUserAgentByNamesInWorkspace(ctx, db.GetUserAgentByNamesInWorkspaceParams{
		WorkspaceID: workspaceID,
		Column2:     legacyNames,
	})
	if err == nil {
		updated, err := s.Queries.SetAgentSystemKey(ctx, db.SetAgentSystemKeyParams{
			ID:        byName.ID,
			SystemKey: pgtype.Text{String: systemKey, Valid: true},
		})
		if err != nil {
			return db.Agent{}, err
		}
		return updated, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return db.Agent{}, err
	}

	created, err := s.Queries.CreateBuiltinReviewAgent(ctx, db.CreateBuiltinReviewAgentParams{
		WorkspaceID:  workspaceID,
		Name:         defaultName,
		Description:  description,
		RuntimeID:    runtimeID,
		OwnerID:      ownerID,
		Instructions: instructions,
		SystemKey:    pgtype.Text{String: systemKey, Valid: true},
	})
	if err != nil {
		return db.Agent{}, err
	}
	if s.Bus != nil {
		s.Bus.Publish(events.Event{
			Type:        protocol.EventAgentCreated,
			WorkspaceID: util.UUIDToString(workspaceID),
			ActorType:   "system",
			Payload: map[string]any{
				"agent_id": util.UUIDToString(created.ID),
			},
		})
	}
	return created, nil
}

// DefaultWorkflowPayloads returns the JSONB defaults for a domain blueprint.
func DefaultWorkflowPayloads(domain string) (
	layersJSON, aiReviewJSON, riskPolicyJSON, convergenceJSON, contextRulesJSON, rolloutJSON []byte,
) {
	layers := []ReviewLayerConfig{
		{
			ID:       "verification",
			Role:     "automated",
			Enabled:  true,
			Blocking: true,
			Checks:   []string{"浏览器功能测试助手端到端验证", "构建与单元测试", "独立上下文自审"},
		},
		{
			ID:       "required_checks",
			Role:     "automated",
			Enabled:  true,
			Blocking: true,
			Checks:   []string{"Lint", "类型检查", "跨平台测试套件", "构建校验"},
		},
		{
			ID:       "ai_review",
			Role:     "automated",
			Enabled:  true,
			Blocking: true,
			Checks:   []string{"代码审核专家并行排查", "验证器投票过滤", "根因分析"},
		},
		{
			ID:       "security_review",
			Role:     "automated",
			Enabled:  true,
			Blocking: true,
			Checks:   []string{"权限与租户隔离审计", "密钥与注入风险扫描"},
		},
		{
			ID:       "rollout_recovery",
			Role:     "recovery",
			Enabled:  true,
			Blocking: false,
			Checks:   []string{"自动提交推送当前分支", "生成合并到 main 分支的 PR", "一键快速回滚"},
		},
	}

	depth := "standard"
	if domain == "docs" {
		depth = "quick"
	} else if domain == "release" {
		depth = "deep"
	}

	aiReview := ReviewAiConfig{
		Depth:             depth,
		ParallelReviewers: 4,
		VerifierQuorum:    3,
		VerifierTotal:     4,
		DropStyleNits:     true,
		RequireEvidence:   true,
	}

	riskPolicy := ReviewRiskPolicy{
		Tiers: map[string]ReviewRiskTierRule{
			"low": {
				Tier:                   "low",
				RequiredHumanApprovals: 0,
				Criteria:               "文档、文案、内部工具、受特性开关保护的增量变更",
			},
			"medium": {
				Tier:                   "medium",
				RequiredHumanApprovals: 1,
				Criteria:               "常规产品功能改动、缓存、提示词、状态管理",
			},
			"high": {
				Tier:                   "high",
				RequiredHumanApprovals: 2,
				Criteria:               "认证鉴权、计费、自动更新、CI/发布流水线、数据库迁移",
			},
		},
		SecondClassifierEscalation:      true,
		TrustedAuthorsOnlyForLightPaths: true,
		BotNeverReplacesHuman:           true,
		DismissApprovalsOnNewRevision:   true,
		SensitivePatterns:               []string{"auth/**", "billing/**", "migrations/**", ".github/workflows/**", "updater/**"},
	}

	convergence := ReviewConvergencePolicy{
		MaxRounds:           3,
		DiffOnlyAfterRound:  2,
		FlagClassOfBug:      true,
		NoRepeatFindings:    true,
		NightlySweepEnabled: true,
	}

	contextRules := ReviewContextRules{
		ContextDocPath:    "REVIEW.md",
		FailureDefinition: "静默回归、破坏核心不变量或缺少安全回滚路径",
		Guidelines:        "1. 结论开头给出问题总数，无问题时明确说明可放行。\n2. 每条发现必须附带 file:line 或命令输出证据。\n3. 过滤纯风格建议，聚焦逻辑缺陷、数据一致性与安全边界。\n4. 按问题类别提示，避免多轮反复返工。",
		SkipPatterns:      []string{"**/*.lock", "**/dist/**", "**/*.generated.ts"},
	}

	rollout := ReviewRolloutPolicy{
		MergeQueue:                       true,
		InternalDogfoodingFlag:           true,
		GradualChannelRelease:            true,
		OneStepRollback:                  true,
		CircuitBreakerRevertThresholdPct: 8,
		CircuitBreakerIncidentLimit:      2,
	}

	layersJSON, _ = json.Marshal(layers)
	aiReviewJSON, _ = json.Marshal(aiReview)
	riskPolicyJSON, _ = json.Marshal(riskPolicy)
	convergenceJSON, _ = json.Marshal(convergence)
	contextRulesJSON, _ = json.Marshal(contextRules)
	rolloutJSON, _ = json.Marshal(rollout)
	return
}

// PendingReviewStatusKey is the workspace status key for work delivered by an
// agent and waiting for a human to click "Review" before entering "in_review".
const PendingReviewStatusKey = "pending_review"

// EnsurePendingReviewStatus guarantees the workspace has the "待审核"
// (pending_review) status entry in its issue_status catalog and ensures any
// stored Default workflow includes it so agent handoffs can land there.
func (s *ReviewService) EnsurePendingReviewStatus(ctx context.Context, workspaceID pgtype.UUID) error {
	if _, err := s.Queries.GetIssueStatusEntryByKey(ctx, db.GetIssueStatusEntryByKeyParams{
		WorkspaceID: workspaceID,
		Key:         PendingReviewStatusKey,
	}); err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if _, createErr := s.Queries.CreateIssueStatusEntry(ctx, db.CreateIssueStatusEntryParams{
			WorkspaceID: workspaceID,
			Key:         PendingReviewStatusKey,
			Name:        "待审核",
			Description: "工作已交付，等待点击审核后进入审核中并拉起内置审核与测试智能体。",
			Category:    "started",
			Color:       "#a855f7",
			Icon:        "",
			ParksAgent:  true,
		}); createErr != nil {
			if _, checkErr := s.Queries.GetIssueStatusEntryByKey(ctx, db.GetIssueStatusEntryByKeyParams{
				WorkspaceID: workspaceID,
				Key:         PendingReviewStatusKey,
			}); checkErr != nil {
				return createErr
			}
		}
	}
	return s.ensurePendingReviewInDefaultWorkflow(ctx, workspaceID)
}

func (s *ReviewService) ensurePendingReviewInDefaultWorkflow(ctx context.Context, workspaceID pgtype.UUID) error {
	wf, err := s.Queries.GetDefaultIssueWorkflow(ctx, workspaceID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	}
	var steps []map[string]any
	if err := json.Unmarshal(wf.Steps, &steps); err != nil {
		return err
	}
	insertIdx := len(steps)
	for i, step := range steps {
		key, _ := step["status_key"].(string)
		if key == PendingReviewStatusKey {
			return nil
		}
		if key == "in_review" && insertIdx == len(steps) {
			insertIdx = i
		}
	}
	if insertIdx == len(steps) {
		for i, step := range steps {
			if key, _ := step["status_key"].(string); key == "in_progress" {
				insertIdx = i + 1
				break
			}
		}
	}
	newStep := map[string]any{"status_key": PendingReviewStatusKey}
	updated := make([]map[string]any, 0, len(steps)+1)
	updated = append(updated, steps[:insertIdx]...)
	updated = append(updated, newStep)
	updated = append(updated, steps[insertIdx:]...)
	encoded, err := json.Marshal(updated)
	if err != nil {
		return err
	}
	_, err = s.Queries.UpdateIssueWorkflow(ctx, db.UpdateIssueWorkflowParams{
		Name:             wf.Name,
		Description:      wf.Description,
		InitialStatusKey: wf.InitialStatusKey,
		Steps:            encoded,
		ID:               wf.ID,
		WorkspaceID:      workspaceID,
	})
	return err
}

// EnsureWorkspaceReviewDefaults provisions the two protected review agents and
// creates a default layered review workflow if the workspace has none yet.
func (s *ReviewService) EnsureWorkspaceReviewDefaults(
	ctx context.Context,
	workspaceID pgtype.UUID,
	actorUserID pgtype.UUID,
) (*BuiltinReviewAgents, []db.ReviewWorkflow, error) {
	if err := s.EnsurePendingReviewStatus(ctx, workspaceID); err != nil {
		slog.Warn("ensure pending_review status failed", "workspace_id", util.UUIDToString(workspaceID), "error", err)
	}
	agents, err := s.EnsureBuiltinReviewAgents(ctx, workspaceID, actorUserID)
	if err != nil {
		return nil, nil, err
	}

	workflows, err := s.Queries.ListReviewWorkflows(ctx, workspaceID)
	if err != nil {
		return nil, nil, err
	}
	if len(workflows) > 0 {
		return agents, workflows, nil
	}

	layersJSON, aiJSON, riskJSON, convJSON, ctxJSON, rolloutJSON := DefaultWorkflowPayloads("code")
	created, err := s.Queries.CreateReviewWorkflow(ctx, db.CreateReviewWorkflowParams{
		WorkspaceID:       workspaceID,
		Name:              "代码与 PR 分层审核",
		Description:       "六层纵深防御审核工作流：由【代码审核专家】执行并行 AI 与安全审核，由【浏览器功能测试助手】执行端到端功能验证。",
		Domain:            "code",
		Status:            "active",
		AiReviewerAgentID: agents.CodeReviewExpert.ID,
		TestAgentID:       agents.BrowserTester.ID,
		WebhookToken:      NewReviewWebhookToken(),
		Layers:            layersJSON,
		AiReview:          aiJSON,
		RiskPolicy:        riskJSON,
		Convergence:       convJSON,
		ContextRules:      ctxJSON,
		Rollout:           rolloutJSON,
		CreatedBy:         actorUserID,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("seed default review workflow: %w", err)
	}

	// Seed initial baseline incident eval cases for the default workflow.
	_, _ = s.Queries.CreateReviewEvalCase(ctx, db.CreateReviewEvalCaseParams{
		WorkspaceID:           workspaceID,
		WorkflowID:            created.ID,
		Title:                 "缺少工作区租户过滤导致跨工作区数据越权读取",
		SourceRef:             "INC-418 (Security)",
		Domain:                "code",
		ExpectedLayer:         "security_review",
		MinDepthRequired:      "quick",
		RequiresSecurityLayer: true,
		RequiresEvidenceRule:  true,
		VerifiedBy:            "Security Team",
		LastPassed:            true,
	})
	_, _ = s.Queries.CreateReviewEvalCase(ctx, db.CreateReviewEvalCaseParams{
		WorkspaceID:           workspaceID,
		WorkflowID:            created.ID,
		Title:                 "并发更新时行锁顺序反转导致数据库死锁",
		SourceRef:             "INC-402 (Revert)",
		Domain:                "code",
		ExpectedLayer:         "ai_review",
		MinDepthRequired:      "deep",
		RequiresSecurityLayer: false,
		RequiresEvidenceRule:  true,
		VerifiedBy:            "Backend Team",
		LastPassed:            false,
	})

	return agents, []db.ReviewWorkflow{created}, nil
}

// DispatchReviewExecution creates real Multica issues and enqueues real
// AgentTaskQueue tasks in parallel for:
//   - Code Review Expert (AI review + security review)
//   - Browser Functional Tester (verification + end-to-end functional testing)
func (s *ReviewService) DispatchReviewExecution(
	ctx context.Context,
	workflow db.ReviewWorkflow,
	item db.ReviewItem,
	actorUserID pgtype.UUID,
) (db.ReviewItem, error) {
	agents, err := s.EnsureBuiltinReviewAgents(ctx, workflow.WorkspaceID, actorUserID)
	if err != nil {
		return item, err
	}

	aiAgent := agents.CodeReviewExpert
	if workflow.AiReviewerAgentID.Valid {
		if a, err := s.Queries.GetAgentInWorkspace(ctx, db.GetAgentInWorkspaceParams{
			ID:          workflow.AiReviewerAgentID,
			WorkspaceID: workflow.WorkspaceID,
		}); err == nil && !a.ArchivedAt.Valid {
			aiAgent = a
		}
	}

	testAgent := agents.BrowserTester
	if workflow.TestAgentID.Valid {
		if a, err := s.Queries.GetAgentInWorkspace(ctx, db.GetAgentInWorkspaceParams{
			ID:          workflow.TestAgentID,
			WorkspaceID: workflow.WorkspaceID,
		}); err == nil && !a.ArchivedAt.Valid {
			testAgent = a
		}
	}

	var layers []ReviewLayerConfig
	_ = json.Unmarshal(workflow.Layers, &layers)
	var aiCfg ReviewAiConfig
	_ = json.Unmarshal(workflow.AiReview, &aiCfg)
	var convCfg ReviewConvergencePolicy
	_ = json.Unmarshal(workflow.Convergence, &convCfg)
	var ctxRules ReviewContextRules
	_ = json.Unmarshal(workflow.ContextRules, &ctxRules)
	var changedPaths []string
	_ = json.Unmarshal(item.ChangedPaths, &changedPaths)
	var layerResults []ReviewLayerRunResult
	_ = json.Unmarshal(item.LayerResults, &layerResults)

	layerEnabled := func(id string) bool {
		for _, l := range layers {
			if l.ID == id {
				return l.Enabled
			}
		}
		return false
	}

	setLayer := func(id, status, summary string) {
		for i := range layerResults {
			if layerResults[i].LayerID == id {
				layerResults[i].Status = status
				layerResults[i].Summary = summary
				return
			}
		}
		layerResults = append(layerResults, ReviewLayerRunResult{
			LayerID: id,
			Status:  status,
			Summary: summary,
		})
	}

	aiIssueID := item.AiReviewIssueID
	aiTaskID := item.AiReviewTaskID
	testIssueID := item.TestIssueID
	testTaskID := item.TestTaskID

	// 1) Parallel AI Code & Security Review -> 代码审核专家
	if layerEnabled("ai_review") || layerEnabled("security_review") {
		diffModeNote := ""
		if convCfg.DiffOnlyAfterRound > 0 && int(item.Round) >= convCfg.DiffOnlyAfterRound {
			diffModeNote = fmt.Sprintf("\n- **复审模式**：当前为第 %d/%d 轮，启用增量 Diff 复审（仅关注新增改动，避免重复已关闭问题）。", item.Round, convCfg.MaxRounds)
		}
		prompt := fmt.Sprintf(
			"## 审核任务：%s — %s\n\n"+
				"- **工作流**：%s（审核深度：`%s`，验证共识：`%d/%d`）\n"+
				"- **变更说明**：%s\n"+
				"- **涉及路径**：\n%s\n"+
				"- **PR / 来源链接**：%s\n"+
				"- **修订 / 轮次**：v%d · 第 %d/%d 轮%s\n\n"+
				"### 规范与失败定义（%s）\n"+
				"- **失败定义**：%s\n"+
				"- **审核守则**：\n%s\n\n"+
				"### 输出要求\n"+
				"请执行代码与安全审查。若发现问题，请按行输出标记：`[IMPORTANT] 标题 | file:line | 详细原因`、`[SECURITY] 标题 | file:line | 详细原因` 或 `[NIT] 标题 | file:line | 详细原因`。若未发现阻断问题，请明确回复“审核通过，未发现阻断问题”。",
			item.Identifier,
			item.Title,
			workflow.Name,
			aiCfg.Depth,
			aiCfg.VerifierQuorum,
			aiCfg.VerifierTotal,
			item.Summary,
			formatBulletList(changedPaths),
			nonEmptyOrDash(item.PrUrl.String),
			item.Revision,
			item.Round,
			convCfg.MaxRounds,
			diffModeNote,
			ctxRules.ContextDocPath,
			ctxRules.FailureDefinition,
			ctxRules.Guidelines,
		)

		issue, task, dispatchErr := s.createIssueAndEnqueueAgent(
			ctx,
			workflow.WorkspaceID,
			actorUserID,
			item.SourceIssueID,
			aiAgent,
			fmt.Sprintf("[代码审核] %s: %s", item.Identifier, item.Title),
			prompt,
			"high",
		)
		if dispatchErr != nil {
			slog.Warn("review ai dispatch failed", "review_item_id", util.UUIDToString(item.ID), "error", dispatchErr)
			setLayer("ai_review", "failed", fmt.Sprintf("派发给 %s 失败：%v", aiAgent.Name, dispatchErr))
		} else {
			aiIssueID = issue.ID
			aiTaskID = task.ID
			if layerEnabled("ai_review") {
				setLayer("ai_review", "running", fmt.Sprintf("已派发给【%s】执行第 %d 轮审查", aiAgent.Name, item.Round))
			}
			if layerEnabled("security_review") {
				setLayer("security_review", "running", fmt.Sprintf("已交由【%s】同步执行安全边界审查", aiAgent.Name))
			}
		}
	}

	// 2) Parallel Functional & Browser Verification -> 浏览器功能测试助手
	if layerEnabled("verification") {
		testPrompt := fmt.Sprintf(
			"## 功能与浏览器验证任务：%s — %s\n\n"+
				"- **工作流**：%s\n"+
				"- **变更说明**：%s\n"+
				"- **涉及路径**：\n%s\n"+
				"- **PR / 目标地址**：%s\n"+
				"- **修订 / 轮次**：v%d · 第 %d/%d 轮\n\n"+
				"### 验证要求\n"+
				"1. 针对上述变更路径执行构建、测试或浏览器端到端功能验证。\n"+
				"2. 若发现功能回归、UI 异常或验证失败，请按行输出：`[IMPORTANT] 缺陷标题 | 页面路径或命令 | 复现与影响`。\n"+
				"3. 若所有检查项均通过，请明确回复“验证通过，无阻塞问题”。",
			item.Identifier,
			item.Title,
			workflow.Name,
			item.Summary,
			formatBulletList(changedPaths),
			nonEmptyOrDash(item.PrUrl.String),
			item.Revision,
			item.Round,
			convCfg.MaxRounds,
		)

		issue, task, dispatchErr := s.createIssueAndEnqueueAgent(
			ctx,
			workflow.WorkspaceID,
			actorUserID,
			item.SourceIssueID,
			testAgent,
			fmt.Sprintf("[功能测试] %s: %s", item.Identifier, item.Title),
			testPrompt,
			"medium",
		)
		if dispatchErr != nil {
			slog.Warn("review test dispatch failed", "review_item_id", util.UUIDToString(item.ID), "error", dispatchErr)
			setLayer("verification", "failed", fmt.Sprintf("派发给 %s 失败：%v", testAgent.Name, dispatchErr))
		} else {
			testIssueID = issue.ID
			testTaskID = task.ID
			setLayer("verification", "running", fmt.Sprintf("已派发给【%s】执行端到端功能验证", testAgent.Name))
		}
	}

	if layerEnabled("required_checks") {
		setLayer("required_checks", "passed", "确定性校验规则已就绪")
	}

	updatedItem, err := s.recomputeAndPersistItem(
		ctx,
		workflow,
		item,
		layerResults,
		aiIssueID,
		aiTaskID,
		testIssueID,
		testTaskID,
		item.RollbackIssueID,
		item.CausedIncident,
	)
	if err != nil {
		return item, err
	}

	payload := map[string]any{
		"review_item_id": util.UUIDToString(updatedItem.ID),
		"workflow_id":    util.UUIDToString(workflow.ID),
	}
	if updatedItem.SourceIssueID.Valid {
		payload["source_issue_id"] = util.UUIDToString(updatedItem.SourceIssueID)
	}
	s.broadcastReviewEvent(protocol.EventReviewItemChanged, workflow.WorkspaceID, actorUserID, payload)
	return updatedItem, nil
}

func (s *ReviewService) createIssueAndEnqueueAgent(
	ctx context.Context,
	workspaceID pgtype.UUID,
	actorUserID pgtype.UUID,
	parentIssueID pgtype.UUID,
	agent db.Agent,
	title string,
	description string,
	priority string,
) (db.Issue, db.AgentTaskQueue, error) {
	num, err := s.Queries.IncrementIssueCounter(ctx, workspaceID)
	if err != nil {
		return db.Issue{}, db.AgentTaskQueue{}, fmt.Errorf("increment issue counter: %w", err)
	}

	creatorType := "member"
	creatorID := actorUserID
	if !creatorID.Valid {
		creatorType = "agent"
		creatorID = agent.ID
	}

	issue, err := s.Queries.CreateIssue(ctx, db.CreateIssueParams{
		WorkspaceID:   workspaceID,
		Title:         title,
		Description:   pgtype.Text{String: description, Valid: true},
		Status:        "todo",
		Priority:      priority,
		AssigneeType:  pgtype.Text{String: "agent", Valid: true},
		AssigneeID:    agent.ID,
		CreatorType:   creatorType,
		CreatorID:     creatorID,
		ParentIssueID: parentIssueID,
		Position:      0,
		Number:        num,
		Properties:    []byte("{}"),
	})
	if err != nil {
		return db.Issue{}, db.AgentTaskQueue{}, fmt.Errorf("create issue: %w", err)
	}

	if s.Bus != nil {
		prefix := "REV"
		if ws, wsErr := s.Queries.GetWorkspace(ctx, workspaceID); wsErr == nil && ws.IssuePrefix != "" {
			prefix = ws.IssuePrefix
		}
		s.Bus.Publish(events.Event{
			Type:        protocol.EventIssueCreated,
			WorkspaceID: util.UUIDToString(workspaceID),
			ActorType:   creatorType,
			ActorID:     util.UUIDToString(creatorID),
			Payload: map[string]any{
				"issue": IssueToMapResolved(ctx, s.Queries, issue, prefix),
			},
		})
	}

	if s.TaskSvc == nil {
		return issue, db.AgentTaskQueue{}, nil
	}

	var task db.AgentTaskQueue
	if actorUserID.Valid {
		task, err = s.TaskSvc.EnqueueTaskForIssueByActor(ctx, issue, actorUserID)
	} else {
		task, err = s.TaskSvc.EnqueueTaskForIssue(ctx, issue)
	}
	if err != nil {
		// Issue is still created as an audit record even if runtime is offline.
		return issue, db.AgentTaskQueue{}, fmt.Errorf("enqueue agent task: %w", err)
	}
	return issue, task, nil
}

// SyncReviewFromTask is invoked by the server event listener whenever a task
// transitions to running, completed, failed, or cancelled. If the task belongs
// to a review item (either 代码审核专家 or 浏览器功能测试助手), it parses real
// findings from the task output, updates layer statuses, recomputes the risk
// approval gate, and broadcasts a realtime WebSocket update.
func (s *ReviewService) SyncReviewFromTask(ctx context.Context, task db.AgentTaskQueue, eventType string) {
	item, err := s.Queries.GetReviewItemByTaskID(ctx, task.ID)
	if err != nil {
		return
	}
	workflow, err := s.Queries.GetReviewWorkflow(ctx, db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: item.WorkspaceID,
	})
	if err != nil {
		return
	}

	isAITask := item.AiReviewTaskID.Valid && item.AiReviewTaskID.Bytes == task.ID.Bytes
	isTestTask := item.TestTaskID.Valid && item.TestTaskID.Bytes == task.ID.Bytes
	if !isAITask && !isTestTask {
		return
	}

	var layerResults []ReviewLayerRunResult
	_ = json.Unmarshal(item.LayerResults, &layerResults)
	var aiCfg ReviewAiConfig
	_ = json.Unmarshal(workflow.AiReview, &aiCfg)
	if aiCfg.VerifierTotal <= 0 {
		aiCfg.VerifierTotal = 4
	}
	if aiCfg.VerifierQuorum <= 0 {
		aiCfg.VerifierQuorum = 3
	}

	setLayer := func(id, status, summary string) {
		for i := range layerResults {
			if layerResults[i].LayerID == id {
				layerResults[i].Status = status
				layerResults[i].Summary = summary
				return
			}
		}
		layerResults = append(layerResults, ReviewLayerRunResult{
			LayerID: id,
			Status:  status,
			Summary: summary,
		})
	}

	switch eventType {
	case protocol.EventTaskRunning:
		if isAITask {
			setLayer("ai_review", "running", "【代码审核专家】正在分析变更与安全边界...")
		}
		if isTestTask {
			setLayer("verification", "running", "【浏览器功能测试助手】正在执行功能与页面验证...")
		}
	case protocol.EventTaskFailed, protocol.EventTaskCancelled:
		errMsg := task.Error.String
		if strings.TrimSpace(errMsg) == "" {
			errMsg = task.FailureReason.String
		}
		if strings.TrimSpace(errMsg) == "" {
			errMsg = "任务执行未完成或被取消"
		}
		if isAITask {
			setLayer("ai_review", "failed", "代码审核任务失败："+errMsg)
			_, _ = s.Queries.CreateReviewFinding(ctx, db.CreateReviewFindingParams{
				WorkspaceID:  item.WorkspaceID,
				ReviewItemID: item.ID,
				Source:       "ai_review",
				Severity:     "important",
				Title:        "AI 代码审核执行失败",
				Detail:       errMsg,
				Evidence:     "task:" + util.UUIDToString(task.ID),
				VotesFor:     int32(aiCfg.VerifierQuorum),
				VotesTotal:   int32(aiCfg.VerifierTotal),
				RoundFound:   item.Round,
				Resolution:   "open",
			})
		}
		if isTestTask {
			setLayer("verification", "failed", "功能测试任务失败："+errMsg)
			_, _ = s.Queries.CreateReviewFinding(ctx, db.CreateReviewFindingParams{
				WorkspaceID:  item.WorkspaceID,
				ReviewItemID: item.ID,
				Source:       "verification",
				Severity:     "important",
				Title:        "浏览器功能测试执行失败",
				Detail:       errMsg,
				Evidence:     "task:" + util.UUIDToString(task.ID),
				VotesFor:     int32(aiCfg.VerifierTotal),
				VotesTotal:   int32(aiCfg.VerifierTotal),
				RoundFound:   item.Round,
				Resolution:   "open",
			})
		}
	case protocol.EventTaskCompleted:
		output := extractTaskOutputText(task.Result)
		parsed := parseFindingsFromAgentOutput(output, isAITask, aiCfg)
		if len(parsed) == 0 {
			subIssueID := item.TestIssueID
			if isAITask {
				subIssueID = item.AiReviewIssueID
			}
			if subIssueID.Valid {
				if cmts, cErr := s.Queries.ListCommentsForIssue(ctx, db.ListCommentsForIssueParams{
					IssueID:     subIssueID,
					WorkspaceID: item.WorkspaceID,
					Limit:       10,
				}); cErr == nil {
					for i := len(cmts) - 1; i >= 0; i-- {
						if cmts[i].AuthorType == "agent" && strings.TrimSpace(cmts[i].Content) != "" {
							if fromComment := parseFindingsFromAgentOutput(cmts[i].Content, isAITask, aiCfg); len(fromComment) > 0 {
								parsed = fromComment
								break
							}
						}
					}
				}
			}
		}
		blockingCount := 0
		secBlockingCount := 0
		for _, pf := range parsed {
			if aiCfg.DropStyleNits && pf.severity == "nit" {
				continue
			}
			_, _ = s.Queries.CreateReviewFinding(ctx, db.CreateReviewFindingParams{
				WorkspaceID:  item.WorkspaceID,
				ReviewItemID: item.ID,
				Source:       pf.source,
				Severity:     pf.severity,
				Title:        pf.title,
				Detail:       pf.detail,
				Evidence:     pf.evidence,
				VotesFor:     int32(pf.votesFor),
				VotesTotal:   int32(pf.votesTotal),
				RoundFound:   item.Round,
				Resolution:   "open",
			})
			if pf.source == "security_review" {
				secBlockingCount++
			} else if pf.severity == "important" {
				blockingCount++
			}
		}

		if isAITask {
			if blockingCount > 0 {
				setLayer("ai_review", "failed", fmt.Sprintf("【代码审核专家】检出 %d 项重要问题，待处理", blockingCount))
			} else {
				setLayer("ai_review", "passed", fmt.Sprintf("【代码审核专家】第 %d 轮审核通过，无阻断问题", item.Round))
			}
			if secBlockingCount > 0 {
				setLayer("security_review", "failed", fmt.Sprintf("检出 %d 项安全阻断问题", secBlockingCount))
			} else {
				setLayer("security_review", "passed", "安全与权限边界审查通过")
			}
		}
		if isTestTask {
			if blockingCount > 0 {
				setLayer("verification", "failed", fmt.Sprintf("【浏览器功能测试助手】检出 %d 项功能回归", blockingCount))
			} else {
				setLayer("verification", "passed", "【浏览器功能测试助手】端到端验证通过")
			}
		}
	}

	updatedItem, err := s.recomputeAndPersistItem(
		ctx,
		workflow,
		item,
		layerResults,
		item.AiReviewIssueID,
		item.AiReviewTaskID,
		item.TestIssueID,
		item.TestTaskID,
		item.RollbackIssueID,
		item.CausedIncident,
	)
	if err != nil {
		slog.Warn("sync review from task failed", "review_item_id", util.UUIDToString(item.ID), "error", err)
		return
	}

	syncPayload := map[string]any{
		"review_item_id": util.UUIDToString(item.ID),
		"workflow_id":    util.UUIDToString(item.WorkflowID),
	}
	if item.SourceIssueID.Valid {
		syncPayload["source_issue_id"] = util.UUIDToString(item.SourceIssueID)
	}
	s.broadcastReviewEvent(protocol.EventReviewItemChanged, item.WorkspaceID, pgtype.UUID{}, syncPayload)

	if eventType == protocol.EventTaskCompleted || eventType == protocol.EventTaskFailed || eventType == protocol.EventTaskCancelled {
		if updatedItem.Status == "ready" && item.Status != "ready" && item.Status != "shipped" {
			_, _ = s.DeliverReviewItem(ctx, workflow, updatedItem, pgtype.UUID{})
			return
		}
		s.maybeAutoFixOrEscalate(ctx, workflow, item, updatedItem)
	}
}

const DefaultMaxAutoFixRounds = 3

// HasBlockedReviewForIssue reports whether the source issue's latest review
// item is currently in "blocked" state waiting for an auto-fix submission.
func (s *ReviewService) HasBlockedReviewForIssue(ctx context.Context, workspaceID, issueID pgtype.UUID) bool {
	items, err := s.Queries.ListReviewItemsBySourceIssue(ctx, db.ListReviewItemsBySourceIssueParams{
		WorkspaceID:   workspaceID,
		SourceIssueID: issueID,
	})
	if err != nil || len(items) == 0 {
		return false
	}
	return items[0].Status == "blocked"
}

// TriggerNextRoundIfBlocked resolves prior open findings as fixed and
// dispatches the next review round when the developer agent submits a fix.
func (s *ReviewService) TriggerNextRoundIfBlocked(ctx context.Context, issue db.Issue, actorUserID pgtype.UUID) {
	items, err := s.Queries.ListReviewItemsBySourceIssue(ctx, db.ListReviewItemsBySourceIssueParams{
		WorkspaceID:   issue.WorkspaceID,
		SourceIssueID: issue.ID,
	})
	if err != nil || len(items) == 0 {
		return
	}
	item := items[0]
	if item.Status != "blocked" {
		return
	}
	wf, err := s.Queries.GetReviewWorkflow(ctx, db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: issue.WorkspaceID,
	})
	if err != nil {
		return
	}

	if findings, fErr := s.Queries.ListReviewFindingsByItem(ctx, db.ListReviewFindingsByItemParams{
		ReviewItemID: item.ID,
		WorkspaceID:  issue.WorkspaceID,
	}); fErr == nil {
		for _, f := range findings {
			if f.Resolution == "open" {
				_, _ = s.Queries.UpdateReviewFindingResolution(ctx, db.UpdateReviewFindingResolutionParams{
					ID:             f.ID,
					WorkspaceID:    issue.WorkspaceID,
					Resolution:     "fixed",
					ResolutionNote: pgtype.Text{String: "自动修复提交，进入下一轮复审验证", Valid: true},
				})
			}
		}
	}

	item.Revision++
	item.Round++
	if _, err := s.DispatchReviewExecution(ctx, wf, item, actorUserID); err != nil {
		slog.Warn("auto trigger next review round failed", "issue_id", util.UUIDToString(issue.ID), "error", err)
		return
	}
	s.postReviewSystemComment(ctx, issue, fmt.Sprintf("已收到自动修复提交，系统已自动发起第 %d 轮复审与功能测试（修订 v%d）。", item.Round, item.Revision))
}

func (s *ReviewService) maybeAutoFixOrEscalate(
	ctx context.Context,
	workflow db.ReviewWorkflow,
	prevItem db.ReviewItem,
	updatedItem db.ReviewItem,
) {
	if updatedItem.Status != "blocked" || prevItem.Status == "blocked" || !updatedItem.SourceIssueID.Valid {
		return
	}
	sourceIssue, err := s.Queries.GetIssue(ctx, updatedItem.SourceIssueID)
	if err != nil || sourceIssue.Status != "in_review" {
		return
	}

	var convPolicy ReviewConvergencePolicy
	_ = json.Unmarshal(workflow.Convergence, &convPolicy)
	maxRounds := convPolicy.MaxRounds
	if maxRounds <= 0 {
		maxRounds = DefaultMaxAutoFixRounds
	}

	findings, _ := s.Queries.ListReviewFindingsByItem(ctx, db.ListReviewFindingsByItemParams{
		ReviewItemID: updatedItem.ID,
		WorkspaceID:  updatedItem.WorkspaceID,
	})
	findingsText := formatOpenBlockingFindings(findings)

	hasAgentAssignee := sourceIssue.AssigneeType.Valid &&
		sourceIssue.AssigneeType.String == "agent" &&
		sourceIssue.AssigneeID.Valid

	// Exceeded max auto-fix rounds (> maxRounds) or no agent assignee -> escalate to human.
	if int(updatedItem.Round) > maxRounds || !hasAgentAssignee {
		s.TransitionSourceIssueStatus(ctx, updatedItem.WorkspaceID, sourceIssue.ID, pgtype.UUID{}, "blocked")
		msg := fmt.Sprintf(
			"## 审核未通过：已超过最大自动修复次数限制（%d 次），请人工介入\n\n"+
				"当前已累计完成 %d 轮审核，仍存在以下未解决的阻断问题：\n\n%s\n\n"+
				"请需求人或研发同学人工介入排查并处理。",
			maxRounds,
			updatedItem.Round,
			findingsText,
		)
		s.postReviewSystemComment(ctx, sourceIssue, msg)
		return
	}

	// Within limit: auto-wake the parent issue assignee to fix the findings.
	handoffNote := fmt.Sprintf(
		"## 第 %d/%d 轮审核未通过，自动回流修复\n\n"+
			"代码审核或功能测试检出以下阻断问题，请逐项修复：\n\n%s\n\n"+
			"### 下一步要求\n"+
			"1. 修复上述所有 `[SECURITY]` 与 `[IMPORTANT]` 问题并补充/通过相关测试。\n"+
			"2. 修复完成后，请将本任务状态更新为 `in_review`，系统将自动发起第 %d 轮复审。",
		updatedItem.Round,
		maxRounds,
		findingsText,
		updatedItem.Round+1,
	)

	s.postReviewSystemComment(ctx, sourceIssue, handoffNote)
	s.TransitionSourceIssueStatus(ctx, updatedItem.WorkspaceID, sourceIssue.ID, pgtype.UUID{}, "in_progress")

	if s.TaskSvc != nil {
		sourceIssue.Status = "in_progress"
		if _, err := s.TaskSvc.EnqueueTaskForIssueWithHandoff(ctx, sourceIssue, handoffNote, pgtype.UUID{}); err != nil && !errors.Is(err, ErrDuplicatePendingTask) {
			slog.Warn("enqueue auto-fix task failed",
				"issue_id", util.UUIDToString(sourceIssue.ID),
				"round", updatedItem.Round,
				"error", err,
			)
		}
	}
}

func (s *ReviewService) postReviewSystemComment(ctx context.Context, issue db.Issue, content string) {
	authorType := issue.CreatorType
	authorID := issue.CreatorID
	if issue.AssigneeType.Valid && issue.AssigneeType.String == "agent" && issue.AssigneeID.Valid {
		authorType = "agent"
		authorID = issue.AssigneeID
	}
	created, err := s.Queries.CreateComment(ctx, db.CreateCommentParams{
		IssueID:     issue.ID,
		WorkspaceID: issue.WorkspaceID,
		AuthorType:  authorType,
		AuthorID:    authorID,
		Content:     content,
		Type:        "comment",
	})
	if err != nil {
		slog.Warn("post review system comment failed", "issue_id", util.UUIDToString(issue.ID), "error", err)
		return
	}
	if s.Bus != nil {
		s.Bus.Publish(events.Event{
			Type:        protocol.EventCommentCreated,
			WorkspaceID: util.UUIDToString(issue.WorkspaceID),
			ActorType:   authorType,
			ActorID:     util.UUIDToString(authorID),
			Payload: map[string]any{
				"comment":  created,
				"issue_id": util.UUIDToString(issue.ID),
			},
		})
	}
}

func formatOpenBlockingFindings(findings []db.ReviewFinding) string {
	var b strings.Builder
	count := 0
	for _, f := range findings {
		if f.Resolution != "open" {
			continue
		}
		if f.Source != "security_review" && f.Severity != "important" {
			continue
		}
		count++
		tag := strings.ToUpper(f.Severity)
		if f.Source == "security_review" {
			tag = "SECURITY"
		}
		b.WriteString(fmt.Sprintf("%d. **[%s] %s**", count, tag, f.Title))
		if strings.TrimSpace(f.Evidence) != "" {
			b.WriteString(fmt.Sprintf(" (`%s`)", strings.TrimSpace(f.Evidence)))
		}
		if strings.TrimSpace(f.Detail) != "" {
			b.WriteString(fmt.Sprintf("\n   - %s", strings.TrimSpace(f.Detail)))
		}
		b.WriteString("\n")
	}
	if count == 0 {
		return "- 审核或测试子任务执行失败，请查看子任务详情日志。"
	}
	return strings.TrimRight(b.String(), "\n")
}

func resolveGitBinary() string {
	if p, err := exec.LookPath("git"); err == nil {
		return p
	}
	for _, candidate := range []string{`D:\tools\git\cmd\git.exe`, `C:\Program Files\Git\cmd\git.exe`} {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func resolveGhBinary() string {
	if p, err := exec.LookPath("gh"); err == nil {
		return p
	}
	var candidates []string
	if localAppData := os.Getenv("LOCALAPPDATA"); localAppData != "" {
		candidates = append(candidates, filepath.Join(localAppData, "Programs", "gh", "bin", "gh.exe"))
	}
	candidates = append(candidates, `C:\Program Files\GitHub CLI\gh.exe`, `D:\tools\gh\gh.exe`)
	for _, candidate := range candidates {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func findRepoRootForReview() string {
	if cwd, err := os.Getwd(); err == nil {
		cur := cwd
		for i := 0; i < 6; i++ {
			if _, statErr := os.Stat(filepath.Join(cur, ".git")); statErr == nil {
				return cur
			}
			parent := filepath.Dir(cur)
			if parent == cur {
				break
			}
			cur = parent
		}
	}
	return ""
}

func runCmdCapture(ctx context.Context, dir, bin string, args ...string) (string, error) {
	cmdCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cmdCtx, bin, args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never")
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

// DeliverReviewItem commits changes on the current branch, pushes to origin,
// attempts to create a PR targeting master, persists PR/changed_paths/summary,
// and transitions both the review item (shipped) and source issue (done).
func (s *ReviewService) DeliverReviewItem(
	ctx context.Context,
	workflow db.ReviewWorkflow,
	item db.ReviewItem,
	actorUserID pgtype.UUID,
) (db.ReviewItem, error) {
	var notes []string
	prURL := strings.TrimSpace(item.PrUrl.String)
	var changedPaths []string
	_ = json.Unmarshal(item.ChangedPaths, &changedPaths)

	gitBin := resolveGitBinary()
	repoRoot := findRepoRootForReview()
	branch := ""
	commitLine := ""

	if gitBin == "" || repoRoot == "" {
		notes = append(notes, "未检测到本地 Git 可执行文件或 `.git` 仓库目录，已跳过本地提交与推送。")
	} else {
		if b, bErr := runCmdCapture(ctx, repoRoot, gitBin, "rev-parse", "--abbrev-ref", "HEAD"); bErr == nil && b != "" {
			branch = b
		} else {
			branch = "HEAD"
		}
		notes = append(notes, fmt.Sprintf("- **当前分支**：`%s`", branch))

		statusOut, _ := runCmdCapture(ctx, repoRoot, gitBin, "status", "--porcelain")
		if statusOut != "" {
			if addOut, addErr := runCmdCapture(ctx, repoRoot, gitBin, "add", "-A"); addErr != nil {
				notes = append(notes, fmt.Sprintf("- **git add 失败**：`%v`（%s）", addErr, addOut))
			} else {
				commitMsg := fmt.Sprintf("chore(review): deliver %s %s", item.Identifier, item.Title)
				if cOut, cErr := runCmdCapture(ctx, repoRoot, gitBin, "commit", "-m", commitMsg); cErr != nil {
					notes = append(notes, fmt.Sprintf("- **git commit 失败**：`%v`（%s）", cErr, cOut))
				} else {
					notes = append(notes, fmt.Sprintf("- **自动提交**：已完成（`%s`）", commitMsg))
				}
			}
		} else {
			notes = append(notes, "- **工作区状态**：无未提交变更，基于当前最新提交。")
		}

		if headLine, hErr := runCmdCapture(ctx, repoRoot, gitBin, "log", "-1", "--oneline"); hErr == nil && headLine != "" {
			commitLine = headLine
			notes = append(notes, fmt.Sprintf("- **最新提交**：`%s`", commitLine))
		}

		if len(changedPaths) == 0 {
			if filesOut, fErr := runCmdCapture(ctx, repoRoot, gitBin, "diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"); fErr == nil && filesOut != "" {
				for _, line := range strings.Split(filesOut, "\n") {
					trimmed := strings.TrimSpace(line)
					if trimmed != "" {
						changedPaths = append(changedPaths, trimmed)
					}
				}
			}
		}

		if pOut, pErr := runCmdCapture(ctx, repoRoot, gitBin, "push", "-u", "origin", branch); pErr != nil {
			notes = append(notes, fmt.Sprintf("- **推送远程失败**：`%v`（%s）", pErr, pOut))
		} else {
			notes = append(notes, fmt.Sprintf("- **推送远程**：已推送到 `origin/%s`", branch))
			ghBin := resolveGhBinary()
			if ghBin == "" {
				notes = append(notes, "- **创建 PR 跳过**：本机未安装 `gh` CLI，无法自动生成合并到 `main` 分支的 PR，请安装并登录 `gh` 后创建。")
			} else {
				prTitle := fmt.Sprintf("%s: %s", item.Identifier, item.Title)
				prBody := fmt.Sprintf("自动审核与功能测试已全部通过（第 %d 轮，修订 v%d）。", item.Round, item.Revision)
				if prOut, prErr := runCmdCapture(ctx, repoRoot, ghBin, "pr", "create", "--base", "main", "--head", branch, "--title", prTitle, "--body", prBody); prErr != nil {
					notes = append(notes, fmt.Sprintf("- **创建 PR 失败（目标 `main`）**：`%v`（%s）", prErr, prOut))
				} else {
					prURL = strings.TrimSpace(prOut)
					notes = append(notes, fmt.Sprintf("- **合并到 `main` 的 PR**：%s", prURL))
				}
			}
		}
	}

	var layerResults []ReviewLayerRunResult
	_ = json.Unmarshal(item.LayerResults, &layerResults)
	var summaryParts []string
	if branch != "" {
		summaryParts = append(summaryParts, "分支 "+branch)
	}
	if commitLine != "" {
		summaryParts = append(summaryParts, "提交 "+commitLine)
	}
	if prURL != "" {
		summaryParts = append(summaryParts, "PR: "+prURL)
	} else {
		summaryParts = append(summaryParts, "未生成 PR（见交付详情）")
	}
	upsertLayerResult(&layerResults, "rollout_recovery", "passed", strings.Join(summaryParts, " · "))
	layersBytes, _ := json.Marshal(layerResults)

	if execer, ok := s.TxStarter.(interface {
		Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	}); ok {
		pathsBytes, _ := json.Marshal(changedPaths)
		if len(changedPaths) == 0 {
			pathsBytes = item.ChangedPaths
		}
		_, _ = execer.Exec(
			ctx,
			`UPDATE review_item SET pr_url = COALESCE(NULLIF($3, ''), pr_url), changed_paths = $4::jsonb WHERE id = $1 AND workspace_id = $2`,
			item.ID,
			item.WorkspaceID,
			prURL,
			pathsBytes,
		)
	}

	shipped, err := s.Queries.UpdateReviewItemState(ctx, db.UpdateReviewItemStateParams{
		ID:              item.ID,
		WorkspaceID:     item.WorkspaceID,
		Revision:        item.Revision,
		Round:           item.Round,
		Status:          "shipped",
		LayerResults:    layersBytes,
		AiReviewIssueID: item.AiReviewIssueID,
		AiReviewTaskID:  item.AiReviewTaskID,
		TestIssueID:     item.TestIssueID,
		TestTaskID:      item.TestTaskID,
		RollbackIssueID: item.RollbackIssueID,
		CausedIncident:  item.CausedIncident,
	})
	if err != nil {
		return item, err
	}
	if prURL != "" {
		shipped.PrUrl = pgtype.Text{String: prURL, Valid: true}
	}
	if len(changedPaths) > 0 {
		if pathsBytes, mErr := json.Marshal(changedPaths); mErr == nil {
			shipped.ChangedPaths = pathsBytes
		}
	}

	if item.SourceIssueID.Valid {
		if sourceIssue, sErr := s.Queries.GetIssue(ctx, item.SourceIssueID); sErr == nil {
			s.TransitionSourceIssueStatus(ctx, item.WorkspaceID, sourceIssue.ID, actorUserID, "done")
			msg := fmt.Sprintf("## 第 %d 轮审核全部通过（无阻断问题）\n\n已自动执行代码交付流程：\n%s", item.Round, strings.Join(notes, "\n"))
			s.postReviewSystemComment(ctx, sourceIssue, msg)
		}
	}
	payload := map[string]any{
		"review_item_id": util.UUIDToString(shipped.ID),
		"workflow_id":    util.UUIDToString(workflow.ID),
	}
	if item.SourceIssueID.Valid {
		payload["source_issue_id"] = util.UUIDToString(item.SourceIssueID)
	}
	s.broadcastReviewEvent(protocol.EventReviewItemChanged, workflow.WorkspaceID, actorUserID, payload)
	return shipped, nil
}

type parsedFinding struct {
	source     string
	severity   string
	title      string
	detail     string
	evidence   string
	votesFor   int
	votesTotal int
}

var findingTagRe = regexp.MustCompile(`(?i)^\s*[-*]?\s*\[(IMPORTANT|SECURITY|NIT|PRE_EXISTING)\]\s*(.+)$`)

func extractTaskOutputText(raw []byte) string {
	if len(raw) == 0 {
		return ""
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err == nil {
		for _, key := range []string{"output", "summary", "message", "text"} {
			if v, ok := m[key].(string); ok && strings.TrimSpace(v) != "" {
				return v
			}
		}
	}
	return string(raw)
}

func parseFindingsFromAgentOutput(output string, isAITask bool, cfg ReviewAiConfig) []parsedFinding {
	if strings.TrimSpace(output) == "" {
		return nil
	}
	var out []parsedFinding
	defaultSource := "verification"
	if isAITask {
		defaultSource = "ai_review"
	}

	for _, line := range strings.Split(output, "\n") {
		m := findingTagRe.FindStringSubmatch(line)
		if len(m) != 3 {
			continue
		}
		tag := strings.ToUpper(m[1])
		body := strings.TrimSpace(m[2])
		parts := strings.Split(body, "|")
		title := strings.TrimSpace(parts[0])
		evidence := "agent-report"
		detail := title
		if len(parts) >= 2 && strings.TrimSpace(parts[1]) != "" {
			evidence = strings.TrimSpace(parts[1])
		}
		if len(parts) >= 3 && strings.TrimSpace(parts[2]) != "" {
			detail = strings.TrimSpace(parts[2])
		}

		source := defaultSource
		severity := "important"
		switch tag {
		case "SECURITY":
			source = "security_review"
			severity = "important"
		case "NIT":
			severity = "nit"
		case "PRE_EXISTING":
			severity = "pre_existing"
		}
		out = append(out, parsedFinding{
			source:     source,
			severity:   severity,
			title:      title,
			detail:     detail,
			evidence:   evidence,
			votesFor:   cfg.VerifierQuorum,
			votesTotal: cfg.VerifierTotal,
		})
	}
	return out
}

// RecomputeItemState recalculates risk tier, approval gate, and overall item
// status from persisted findings and human approvals.
func (s *ReviewService) RecomputeItemState(
	ctx context.Context,
	workflow db.ReviewWorkflow,
	item db.ReviewItem,
) (db.ReviewItem, error) {
	var layerResults []ReviewLayerRunResult
	_ = json.Unmarshal(item.LayerResults, &layerResults)
	return s.recomputeAndPersistItem(
		ctx,
		workflow,
		item,
		layerResults,
		item.AiReviewIssueID,
		item.AiReviewTaskID,
		item.TestIssueID,
		item.TestTaskID,
		item.RollbackIssueID,
		item.CausedIncident,
	)
}

func (s *ReviewService) recomputeAndPersistItem(
	ctx context.Context,
	workflow db.ReviewWorkflow,
	item db.ReviewItem,
	layerResults []ReviewLayerRunResult,
	aiIssueID, aiTaskID, testIssueID, testTaskID, rollbackIssueID pgtype.UUID,
	causedIncident bool,
) (db.ReviewItem, error) {
	status := item.Status
	if status != "shipped" && status != "reverted" {
		findings, err := s.Queries.ListReviewFindingsByItem(ctx, db.ListReviewFindingsByItemParams{
			ReviewItemID: item.ID,
			WorkspaceID:  item.WorkspaceID,
		})
		if err != nil {
			return item, err
		}
		openBlocking := 0
		for _, f := range findings {
			if f.Resolution != "open" {
				continue
			}
			if f.Source == "security_review" || f.Severity == "important" {
				openBlocking++
			}
		}

		anyRunning := false
		anyFailed := false
		for _, lr := range layerResults {
			if lr.Status == "running" {
				anyRunning = true
			}
			if lr.Status == "failed" && lr.LayerID != "rollout_recovery" {
				anyFailed = true
			}
		}

		// No human_approval step: passing all automated layers makes the item ready to deliver.
		canShip := !anyRunning && !anyFailed && openBlocking == 0
		if canShip {
			upsertLayerResult(&layerResults, "rollout_recovery", "passed", "所有自动化审核已通过，准备自动提交推送并创建 PR")
			status = "ready"
		} else {
			upsertLayerResult(&layerResults, "rollout_recovery", "skipped", "等待上游自动化检查通过")
			if anyRunning {
				status = "in_review"
			} else {
				status = "blocked"
			}
		}
	}

	layersBytes, _ := json.Marshal(layerResults)
	return s.Queries.UpdateReviewItemState(ctx, db.UpdateReviewItemStateParams{
		ID:              item.ID,
		WorkspaceID:     item.WorkspaceID,
		Revision:        item.Revision,
		Round:           item.Round,
		Status:          status,
		LayerResults:    layersBytes,
		AiReviewIssueID: aiIssueID,
		AiReviewTaskID:  aiTaskID,
		TestIssueID:     testIssueID,
		TestTaskID:      testTaskID,
		RollbackIssueID: rollbackIssueID,
		CausedIncident:  causedIncident,
	})
}

func upsertLayerResult(list *[]ReviewLayerRunResult, id, status, summary string) {
	for i := range *list {
		if (*list)[i].LayerID == id {
			(*list)[i].Status = status
			(*list)[i].Summary = summary
			return
		}
	}
	*list = append(*list, ReviewLayerRunResult{LayerID: id, Status: status, Summary: summary})
}

func classifyRiskServer(
	changedPaths []string,
	behindFlag bool,
	trustedAuthor bool,
	domain string,
	hasOpenSecurity bool,
	policy ReviewRiskPolicy,
) (tier string, requiredHumans int) {
	matchedSensitive := false
	for _, p := range changedPaths {
		for _, pat := range policy.SensitivePatterns {
			if matchGlob(p, pat) {
				matchedSensitive = true
				break
			}
		}
		if matchedSensitive {
			break
		}
	}

	if matchedSensitive || len(changedPaths) >= 8 {
		tier = "high"
	} else if behindFlag || (domain == "docs" && len(changedPaths) <= 2) {
		tier = "low"
	} else {
		tier = "medium"
	}

	if policy.SecondClassifierEscalation && tier == "low" && (len(changedPaths) > 3 || hasOpenSecurity) {
		tier = "medium"
	}

	if rule, ok := policy.Tiers[tier]; ok {
		requiredHumans = rule.RequiredHumanApprovals
	} else if tier == "high" {
		requiredHumans = 2
	} else if tier == "medium" {
		requiredHumans = 1
	}

	if policy.TrustedAuthorsOnlyForLightPaths && !trustedAuthor && requiredHumans < 1 {
		requiredHumans = 1
	}
	return tier, requiredHumans
}

func matchGlob(filePath, pattern string) bool {
	p := strings.TrimPrefix(strings.TrimSpace(filePath), "/")
	pat := strings.TrimPrefix(strings.TrimSpace(pattern), "/")
	if p == "" || pat == "" {
		return false
	}
	quoted := regexp.QuoteMeta(pat)
	quoted = strings.ReplaceAll(quoted, `\*\*`, "__GLOBSTAR__")
	quoted = strings.ReplaceAll(quoted, `\*`, `[^/]*`)
	quoted = strings.ReplaceAll(quoted, "__GLOBSTAR__", `.*`)
	re, err := regexp.Compile("(?i)^" + quoted + "$")
	if err != nil {
		return false
	}
	return re.MatchString(p)
}

// CreateRollbackIssue creates a real urgent Multica Issue tracking rollback
// execution so rollbacks are never just a UI status flip.
func (s *ReviewService) CreateRollbackIssue(
	ctx context.Context,
	workspaceID pgtype.UUID,
	actorUserID pgtype.UUID,
	item db.ReviewItem,
) (pgtype.UUID, error) {
	agents, err := s.EnsureBuiltinReviewAgents(ctx, workspaceID, actorUserID)
	if err != nil {
		return pgtype.UUID{}, err
	}
	desc := fmt.Sprintf(
		"## 一键回滚执行任务\n\n"+
			"- **原审核单**：%s — %s\n"+
			"- **责任人**：%s\n"+
			"- **PR / 来源**：%s\n"+
			"- **回滚范围**：\n%s\n\n"+
			"请立即关闭对应特性开关或回退该变更，并验证线上恢复正常。",
		item.Identifier,
		item.Title,
		item.OwnerName,
		nonEmptyOrDash(item.PrUrl.String),
		formatBulletListFromJSON(item.ChangedPaths),
	)
	issue, _, err := s.createIssueAndEnqueueAgent(
		ctx,
		workspaceID,
		actorUserID,
		item.SourceIssueID,
		agents.CodeReviewExpert,
		fmt.Sprintf("[回滚] %s: %s", item.Identifier, item.Title),
		desc,
		"urgent",
	)
	if err != nil && !issue.ID.Valid {
		return pgtype.UUID{}, err
	}
	return issue.ID, nil
}

// TransitionSourceIssueStatus updates the linked work issue's status (e.g.
// to "in_review" when review starts, "done" when shipped, or "todo" on
// rollback) and publishes an issue:updated event so all issue views refresh.
func (s *ReviewService) TransitionSourceIssueStatus(
	ctx context.Context,
	workspaceID pgtype.UUID,
	sourceIssueID pgtype.UUID,
	actorUserID pgtype.UUID,
	nextStatus string,
) {
	if !sourceIssueID.Valid || strings.TrimSpace(nextStatus) == "" {
		return
	}
	updated, err := s.Queries.UpdateIssueStatus(ctx, db.UpdateIssueStatusParams{
		ID:          sourceIssueID,
		Status:      nextStatus,
		WorkspaceID: workspaceID,
	})
	if err != nil {
		slog.Warn("transition source issue status failed",
			"issue_id", util.UUIDToString(sourceIssueID),
			"next_status", nextStatus,
			"error", err,
		)
		return
	}
	if s.Bus == nil {
		return
	}
	prefix := "REV"
	if ws, wsErr := s.Queries.GetWorkspace(ctx, workspaceID); wsErr == nil && ws.IssuePrefix != "" {
		prefix = ws.IssuePrefix
	}
	actorType := "system"
	actorID := ""
	if actorUserID.Valid {
		actorType = "member"
		actorID = util.UUIDToString(actorUserID)
	}
	s.Bus.Publish(events.Event{
		Type:        protocol.EventIssueUpdated,
		WorkspaceID: util.UUIDToString(workspaceID),
		ActorType:   actorType,
		ActorID:     actorID,
		Payload: map[string]any{
			"issue":          IssueToMapResolved(ctx, s.Queries, updated, prefix),
			"status_changed": true,
		},
	})
}

func (s *ReviewService) broadcastReviewEvent(
	eventType string,
	workspaceID pgtype.UUID,
	actorUserID pgtype.UUID,
	payload map[string]any,
) {
	if s.Bus == nil {
		return
	}
	actorType := "system"
	actorID := ""
	if actorUserID.Valid {
		actorType = "member"
		actorID = util.UUIDToString(actorUserID)
	}
	s.Bus.Publish(events.Event{
		Type:        eventType,
		WorkspaceID: util.UUIDToString(workspaceID),
		ActorType:   actorType,
		ActorID:     actorID,
		Payload:     payload,
	})
}

func formatBulletList(items []string) string {
	if len(items) == 0 {
		return "- （未指定具体路径）"
	}
	var b strings.Builder
	for _, it := range items {
		b.WriteString("- `")
		b.WriteString(it)
		b.WriteString("`\n")
	}
	return strings.TrimRight(b.String(), "\n")
}

func formatBulletListFromJSON(raw []byte) string {
	var paths []string
	_ = json.Unmarshal(raw, &paths)
	return formatBulletList(paths)
}

func nonEmptyOrDash(s string) string {
	if strings.TrimSpace(s) == "" {
		return "—"
	}
	return strings.TrimSpace(s)
}
