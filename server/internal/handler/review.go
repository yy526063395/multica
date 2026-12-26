package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// ── Response types ──────────────────────────────────────────────────────────

type ReviewBuiltinAgentSummary struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	SystemKey string `json:"system_key"`
	Status    string `json:"status"`
	Protected bool   `json:"protected"`
}

type ReviewWorkflowResponse struct {
	ID                string          `json:"id"`
	WorkspaceID       string          `json:"workspace_id"`
	Name              string          `json:"name"`
	Description       string          `json:"description"`
	Domain            string          `json:"domain"`
	Status            string          `json:"status"`
	AiReviewerAgentID *string         `json:"ai_reviewer_agent_id"`
	TestAgentID       *string         `json:"test_agent_id"`
	WebhookPath       string          `json:"webhook_path"`
	WebhookURL        string          `json:"webhook_url"`
	Layers            json.RawMessage `json:"layers"`
	AiReview          json.RawMessage `json:"ai_review"`
	RiskPolicy        json.RawMessage `json:"risk_policy"`
	Convergence       json.RawMessage `json:"convergence"`
	ContextRules      json.RawMessage `json:"context_rules"`
	Rollout           json.RawMessage `json:"rollout"`
	CreatedAt         string          `json:"created_at"`
	UpdatedAt         string          `json:"updated_at"`
}

type ReviewFindingResponse struct {
	ID             string  `json:"id"`
	Source         string  `json:"source"`
	Severity       string  `json:"severity"`
	Title          string  `json:"title"`
	Detail         string  `json:"detail"`
	Evidence       string  `json:"evidence"`
	BugClass       *string `json:"bug_class,omitempty"`
	VotesFor       int32   `json:"votes_for"`
	VotesTotal     int32   `json:"votes_total"`
	RoundFound     int32   `json:"round_found"`
	Resolution     string  `json:"resolution"`
	ResolutionNote *string `json:"resolution_note,omitempty"`
}

type ReviewApprovalResponse struct {
	ID           string  `json:"id"`
	ApproverID   *string `json:"approver_id,omitempty"`
	ApproverName string  `json:"approver_name"`
	Revision     int32   `json:"revision"`
	ApprovedAt   string  `json:"approved_at"`
	Note         *string `json:"note,omitempty"`
}

type ReviewItemResponse struct {
	ID                string                   `json:"id"`
	WorkflowID        string                   `json:"workflow_id"`
	Identifier        string                   `json:"identifier"`
	Title             string                   `json:"title"`
	Summary           string                   `json:"summary"`
	Domain            string                   `json:"domain"`
	AuthorName        string                   `json:"author_name"`
	AuthorType        string                   `json:"author_type"`
	OwnerName         string                   `json:"owner_name"`
	TrustedAuthor     bool                     `json:"trusted_author"`
	BehindFeatureFlag bool                     `json:"behind_feature_flag"`
	ChangedPaths      []string                 `json:"changed_paths"`
	PrURL             *string                  `json:"pr_url,omitempty"`
	SourceIssueID     *string                  `json:"source_issue_id,omitempty"`
	AiReviewIssueID   *string                  `json:"ai_review_issue_id,omitempty"`
	AiReviewTaskID    *string                  `json:"ai_review_task_id,omitempty"`
	TestIssueID       *string                  `json:"test_issue_id,omitempty"`
	TestTaskID        *string                  `json:"test_task_id,omitempty"`
	RollbackIssueID   *string                  `json:"rollback_issue_id,omitempty"`
	Revision          int32                    `json:"revision"`
	Round             int32                    `json:"round"`
	Status            string                   `json:"status"`
	LayerResults      json.RawMessage          `json:"layer_results"`
	Findings          []ReviewFindingResponse  `json:"findings"`
	HumanApprovals    []ReviewApprovalResponse `json:"human_approvals"`
	HumanWaitMinutes  int32                    `json:"human_wait_minutes"`
	CausedIncident    bool                     `json:"caused_incident"`
	CreatedAt         string                   `json:"created_at"`
	UpdatedAt         string                   `json:"updated_at"`
}

type ReviewEvalCaseResponse struct {
	ID                    string `json:"id"`
	WorkflowID            string `json:"workflow_id"`
	Title                 string `json:"title"`
	SourceRef             string `json:"source_ref"`
	Domain                string `json:"domain"`
	ExpectedLayer         string `json:"expected_layer"`
	MinDepthRequired      string `json:"min_depth_required"`
	RequiresSecurityLayer bool   `json:"requires_security_layer"`
	RequiresEvidenceRule  bool   `json:"requires_evidence_rule"`
	VerifiedBy            string `json:"verified_by"`
	LastPassed            bool   `json:"last_passed"`
	CreatedAt             string `json:"created_at"`
}

type ReviewEvalRunResponse struct {
	ID            string `json:"id"`
	WorkflowID    string `json:"workflow_id"`
	RanAt         string `json:"ran_at"`
	Passed        int32  `json:"passed"`
	Total         int32  `json:"total"`
	ScorePct      int32  `json:"score_pct"`
	DepthSnapshot string `json:"depth_snapshot"`
}

type ReviewWorkspacePayload struct {
	Workflows     []ReviewWorkflowResponse `json:"workflows"`
	Items         []ReviewItemResponse     `json:"items"`
	EvalCases     []ReviewEvalCaseResponse `json:"eval_cases"`
	EvalRuns      []ReviewEvalRunResponse  `json:"eval_runs"`
	BuiltinAgents struct {
		CodeReviewExpert ReviewBuiltinAgentSummary `json:"code_review_expert"`
		BrowserTester    ReviewBuiltinAgentSummary `json:"browser_tester"`
	} `json:"builtin_agents"`
}

func (h *Handler) reviewWorkflowToResponse(wf db.ReviewWorkflow) ReviewWorkflowResponse {
	webhookPath := ""
	webhookURL := ""
	if wf.WebhookToken != "" {
		webhookPath = "/api/webhooks/reviews/" + wf.WebhookToken
		base := strings.TrimRight(h.cfg.PublicURL, "/")
		if base != "" {
			webhookURL = base + webhookPath
		} else {
			webhookURL = webhookPath
		}
	}
	return ReviewWorkflowResponse{
		ID:                uuidToString(wf.ID),
		WorkspaceID:       uuidToString(wf.WorkspaceID),
		Name:              wf.Name,
		Description:       wf.Description,
		Domain:            wf.Domain,
		Status:            wf.Status,
		AiReviewerAgentID: uuidToPtr(wf.AiReviewerAgentID),
		TestAgentID:       uuidToPtr(wf.TestAgentID),
		WebhookPath:       webhookPath,
		WebhookURL:        webhookURL,
		Layers:            rawOrDefault(wf.Layers, "[]"),
		AiReview:          rawOrDefault(wf.AiReview, "{}"),
		RiskPolicy:        rawOrDefault(wf.RiskPolicy, "{}"),
		Convergence:       rawOrDefault(wf.Convergence, "{}"),
		ContextRules:      rawOrDefault(wf.ContextRules, "{}"),
		Rollout:           rawOrDefault(wf.Rollout, "{}"),
		CreatedAt:         timestampToString(wf.CreatedAt),
		UpdatedAt:         timestampToString(wf.UpdatedAt),
	}
}

func reviewFindingToResponse(f db.ReviewFinding) ReviewFindingResponse {
	return ReviewFindingResponse{
		ID:             uuidToString(f.ID),
		Source:         f.Source,
		Severity:       f.Severity,
		Title:          f.Title,
		Detail:         f.Detail,
		Evidence:       f.Evidence,
		BugClass:       textToPtr(f.BugClass),
		VotesFor:       f.VotesFor,
		VotesTotal:     f.VotesTotal,
		RoundFound:     f.RoundFound,
		Resolution:     f.Resolution,
		ResolutionNote: textToPtr(f.ResolutionNote),
	}
}

func reviewApprovalToResponse(a db.ReviewApproval) ReviewApprovalResponse {
	return ReviewApprovalResponse{
		ID:           uuidToString(a.ID),
		ApproverID:   uuidToPtr(a.ApproverID),
		ApproverName: a.ApproverName,
		Revision:     a.Revision,
		ApprovedAt:   timestampToString(a.ApprovedAt),
		Note:         textToPtr(a.Note),
	}
}

func reviewItemToResponse(
	item db.ReviewItem,
	findings []db.ReviewFinding,
	approvals []db.ReviewApproval,
) ReviewItemResponse {
	paths := []string{}
	_ = json.Unmarshal(item.ChangedPaths, &paths)
	if paths == nil {
		paths = []string{}
	}
	fResp := make([]ReviewFindingResponse, 0, len(findings))
	for _, f := range findings {
		fResp = append(fResp, reviewFindingToResponse(f))
	}
	aResp := make([]ReviewApprovalResponse, 0, len(approvals))
	for _, a := range approvals {
		aResp = append(aResp, reviewApprovalToResponse(a))
	}
	return ReviewItemResponse{
		ID:                uuidToString(item.ID),
		WorkflowID:        uuidToString(item.WorkflowID),
		Identifier:        item.Identifier,
		Title:             item.Title,
		Summary:           item.Summary,
		Domain:            item.Domain,
		AuthorName:        item.AuthorName,
		AuthorType:        item.AuthorType,
		OwnerName:         item.OwnerName,
		TrustedAuthor:     item.TrustedAuthor,
		BehindFeatureFlag: item.BehindFeatureFlag,
		ChangedPaths:      paths,
		PrURL:             textToPtr(item.PrUrl),
		SourceIssueID:     uuidToPtr(item.SourceIssueID),
		AiReviewIssueID:   uuidToPtr(item.AiReviewIssueID),
		AiReviewTaskID:    uuidToPtr(item.AiReviewTaskID),
		TestIssueID:       uuidToPtr(item.TestIssueID),
		TestTaskID:        uuidToPtr(item.TestTaskID),
		RollbackIssueID:   uuidToPtr(item.RollbackIssueID),
		Revision:          item.Revision,
		Round:             item.Round,
		Status:            item.Status,
		LayerResults:      rawOrDefault(item.LayerResults, "[]"),
		Findings:          fResp,
		HumanApprovals:    aResp,
		HumanWaitMinutes:  item.HumanWaitMinutes,
		CausedIncident:    item.CausedIncident,
		CreatedAt:         timestampToString(item.CreatedAt),
		UpdatedAt:         timestampToString(item.UpdatedAt),
	}
}

func reviewEvalCaseToResponse(c db.ReviewEvalCase) ReviewEvalCaseResponse {
	return ReviewEvalCaseResponse{
		ID:                    uuidToString(c.ID),
		WorkflowID:            uuidToString(c.WorkflowID),
		Title:                 c.Title,
		SourceRef:             c.SourceRef,
		Domain:                c.Domain,
		ExpectedLayer:         c.ExpectedLayer,
		MinDepthRequired:      c.MinDepthRequired,
		RequiresSecurityLayer: c.RequiresSecurityLayer,
		RequiresEvidenceRule:  c.RequiresEvidenceRule,
		VerifiedBy:            c.VerifiedBy,
		LastPassed:            c.LastPassed,
		CreatedAt:             timestampToString(c.CreatedAt),
	}
}

func reviewEvalRunToResponse(r db.ReviewEvalRun) ReviewEvalRunResponse {
	return ReviewEvalRunResponse{
		ID:            uuidToString(r.ID),
		WorkflowID:    uuidToString(r.WorkflowID),
		RanAt:         timestampToString(r.RanAt),
		Passed:        r.Passed,
		Total:         r.Total,
		ScorePct:      r.ScorePct,
		DepthSnapshot: r.DepthSnapshot,
	}
}

func rawOrDefault(raw []byte, fallback string) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage(fallback)
	}
	return json.RawMessage(raw)
}

func reviewBuiltinAgentSummary(a db.Agent) ReviewBuiltinAgentSummary {
	return ReviewBuiltinAgentSummary{
		ID:        uuidToString(a.ID),
		Name:      a.Name,
		SystemKey: a.SystemKey.String,
		Status:    a.Status,
		Protected: a.SystemKey.Valid && a.SystemKey.String != "",
	}
}

// ── Handlers ────────────────────────────────────────────────────────────────

// GetReviewWorkspace returns all review workflows, queue items, findings,
// approvals, eval cases/runs, and the two protected built-in review agents for
// the active workspace.
func (h *Handler) GetReviewWorkspace(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	userUUID := pgtype.UUID{}
	if uid := requestUserID(r); uid != "" {
		userUUID = parseUUID(uid)
	}

	agents, workflows, err := h.ReviewService.EnsureWorkspaceReviewDefaults(r.Context(), wsUUID, userUUID)
	if err != nil {
		slog.Warn("ensure review workspace defaults failed", "workspace_id", wsID, "error", err)
		writeError(w, http.StatusInternalServerError, "failed to load review workspace")
		return
	}

	items, err := h.Queries.ListReviewItemsByWorkspace(r.Context(), wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list review items")
		return
	}
	findings, err := h.Queries.ListReviewFindingsByWorkspace(r.Context(), wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list review findings")
		return
	}
	approvals, err := h.Queries.ListReviewApprovalsByWorkspace(r.Context(), wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list review approvals")
		return
	}
	evalCases, err := h.Queries.ListReviewEvalCasesByWorkspace(r.Context(), wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list eval cases")
		return
	}
	evalRuns, err := h.Queries.ListReviewEvalRunsByWorkspace(r.Context(), wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list eval runs")
		return
	}

	findingsByItem := make(map[string][]db.ReviewFinding)
	for _, f := range findings {
		key := uuidToString(f.ReviewItemID)
		findingsByItem[key] = append(findingsByItem[key], f)
	}
	approvalsByItem := make(map[string][]db.ReviewApproval)
	for _, a := range approvals {
		key := uuidToString(a.ReviewItemID)
		approvalsByItem[key] = append(approvalsByItem[key], a)
	}

	payload := ReviewWorkspacePayload{
		Workflows: make([]ReviewWorkflowResponse, 0, len(workflows)),
		Items:     make([]ReviewItemResponse, 0, len(items)),
		EvalCases: make([]ReviewEvalCaseResponse, 0, len(evalCases)),
		EvalRuns:  make([]ReviewEvalRunResponse, 0, len(evalRuns)),
	}
	for _, wf := range workflows {
		payload.Workflows = append(payload.Workflows, h.reviewWorkflowToResponse(wf))
	}
	for _, item := range items {
		key := uuidToString(item.ID)
		payload.Items = append(payload.Items, reviewItemToResponse(item, findingsByItem[key], approvalsByItem[key]))
	}
	for _, c := range evalCases {
		payload.EvalCases = append(payload.EvalCases, reviewEvalCaseToResponse(c))
	}
	for _, run := range evalRuns {
		payload.EvalRuns = append(payload.EvalRuns, reviewEvalRunToResponse(run))
	}
	payload.BuiltinAgents.CodeReviewExpert = reviewBuiltinAgentSummary(agents.CodeReviewExpert)
	payload.BuiltinAgents.BrowserTester = reviewBuiltinAgentSummary(agents.BrowserTester)

	writeJSON(w, http.StatusOK, payload)
}

type createReviewWorkflowRequest struct {
	Name              string          `json:"name"`
	Description       string          `json:"description"`
	Domain            string          `json:"domain"`
	Status            string          `json:"status"`
	AiReviewerAgentID *string         `json:"ai_reviewer_agent_id"`
	TestAgentID       *string         `json:"test_agent_id"`
	Layers            json.RawMessage `json:"layers"`
	AiReview          json.RawMessage `json:"ai_review"`
	RiskPolicy        json.RawMessage `json:"risk_policy"`
	Convergence       json.RawMessage `json:"convergence"`
	ContextRules      json.RawMessage `json:"context_rules"`
	Rollout           json.RawMessage `json:"rollout"`
}

func (h *Handler) CreateReviewWorkflow(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	userID := requestUserID(r)
	userUUID := pgtype.UUID{}
	if userID != "" {
		userUUID = parseUUID(userID)
	}

	var req createReviewWorkflowRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	domain := strings.TrimSpace(req.Domain)
	if domain == "" {
		domain = "code"
	}
	status := strings.TrimSpace(req.Status)
	if status != "active" && status != "paused" {
		status = "active"
	}

	agents, err := h.ReviewService.EnsureBuiltinReviewAgents(r.Context(), wsUUID, userUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to resolve built-in review agents")
		return
	}
	aiAgentID := agents.CodeReviewExpert.ID
	if req.AiReviewerAgentID != nil && strings.TrimSpace(*req.AiReviewerAgentID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.AiReviewerAgentID, "ai_reviewer_agent_id")
		if !ok {
			return
		}
		aiAgentID = parsed
	}
	testAgentID := agents.BrowserTester.ID
	if req.TestAgentID != nil && strings.TrimSpace(*req.TestAgentID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.TestAgentID, "test_agent_id")
		if !ok {
			return
		}
		testAgentID = parsed
	}

	defLayers, defAI, defRisk, defConv, defCtx, defRollout := service.DefaultWorkflowPayloads(domain)
	pickJSON := func(in json.RawMessage, def []byte) []byte {
		if len(in) > 0 && string(in) != "null" {
			return []byte(in)
		}
		return def
	}

	created, err := h.Queries.CreateReviewWorkflow(r.Context(), db.CreateReviewWorkflowParams{
		WorkspaceID:       wsUUID,
		Name:              name,
		Description:       strings.TrimSpace(req.Description),
		Domain:            domain,
		Status:            status,
		AiReviewerAgentID: aiAgentID,
		TestAgentID:       testAgentID,
		WebhookToken:      service.NewReviewWebhookToken(),
		Layers:            pickJSON(req.Layers, defLayers),
		AiReview:          pickJSON(req.AiReview, defAI),
		RiskPolicy:        pickJSON(req.RiskPolicy, defRisk),
		Convergence:       pickJSON(req.Convergence, defConv),
		ContextRules:      pickJSON(req.ContextRules, defCtx),
		Rollout:           pickJSON(req.Rollout, defRollout),
		CreatedBy:         userUUID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create review workflow")
		return
	}

	actorType, actorID := h.resolveActor(r, userID, wsID)
	h.publish(protocol.EventReviewWorkflowChanged, wsID, actorType, actorID, map[string]any{
		"workflow_id": uuidToString(created.ID),
		"action":      "created",
	})
	writeJSON(w, http.StatusCreated, h.reviewWorkflowToResponse(created))
}

func (h *Handler) UpdateReviewWorkflow(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	wfUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}

	existing, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          wfUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "review workflow not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to load review workflow")
		return
	}

	var req createReviewWorkflowRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	name := existing.Name
	if strings.TrimSpace(req.Name) != "" {
		name = strings.TrimSpace(req.Name)
	}
	desc := existing.Description
	if req.Description != "" {
		desc = req.Description
	}
	domain := existing.Domain
	if strings.TrimSpace(req.Domain) != "" {
		domain = strings.TrimSpace(req.Domain)
	}
	status := existing.Status
	if req.Status == "active" || req.Status == "paused" {
		status = req.Status
	}
	aiAgentID := existing.AiReviewerAgentID
	if req.AiReviewerAgentID != nil && strings.TrimSpace(*req.AiReviewerAgentID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.AiReviewerAgentID, "ai_reviewer_agent_id")
		if !ok {
			return
		}
		aiAgentID = parsed
	}
	testAgentID := existing.TestAgentID
	if req.TestAgentID != nil && strings.TrimSpace(*req.TestAgentID) != "" {
		parsed, ok := parseUUIDOrBadRequest(w, *req.TestAgentID, "test_agent_id")
		if !ok {
			return
		}
		testAgentID = parsed
	}
	keepOr := func(in json.RawMessage, cur []byte) []byte {
		if len(in) > 0 && string(in) != "null" {
			return []byte(in)
		}
		return cur
	}

	updated, err := h.Queries.UpdateReviewWorkflow(r.Context(), db.UpdateReviewWorkflowParams{
		ID:                wfUUID,
		WorkspaceID:       wsUUID,
		Name:              name,
		Description:       desc,
		Domain:            domain,
		Status:            status,
		AiReviewerAgentID: aiAgentID,
		TestAgentID:       testAgentID,
		Layers:            keepOr(req.Layers, existing.Layers),
		AiReview:          keepOr(req.AiReview, existing.AiReview),
		RiskPolicy:        keepOr(req.RiskPolicy, existing.RiskPolicy),
		Convergence:       keepOr(req.Convergence, existing.Convergence),
		ContextRules:      keepOr(req.ContextRules, existing.ContextRules),
		Rollout:           keepOr(req.Rollout, existing.Rollout),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update review workflow")
		return
	}

	// Recompute open items under this workflow after rule changes.
	if items, listErr := h.Queries.ListReviewItemsByWorkspace(r.Context(), wsUUID); listErr == nil {
		for _, item := range items {
			if item.WorkflowID.Bytes == wfUUID.Bytes {
				_, _ = h.ReviewService.RecomputeItemState(r.Context(), updated, item)
			}
		}
	}

	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventReviewWorkflowChanged, wsID, actorType, actorID, map[string]any{
		"workflow_id": uuidToString(updated.ID),
		"action":      "updated",
	})
	writeJSON(w, http.StatusOK, h.reviewWorkflowToResponse(updated))
}

func (h *Handler) DuplicateReviewWorkflow(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	wfUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	src, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          wfUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}
	userUUID := pgtype.UUID{}
	if uid := requestUserID(r); uid != "" {
		userUUID = parseUUID(uid)
	}
	copied, err := h.Queries.CreateReviewWorkflow(r.Context(), db.CreateReviewWorkflowParams{
		WorkspaceID:       wsUUID,
		Name:              src.Name + " (Copy)",
		Description:       src.Description,
		Domain:            src.Domain,
		Status:            src.Status,
		AiReviewerAgentID: src.AiReviewerAgentID,
		TestAgentID:       src.TestAgentID,
		WebhookToken:      service.NewReviewWebhookToken(),
		Layers:            src.Layers,
		AiReview:          src.AiReview,
		RiskPolicy:        src.RiskPolicy,
		Convergence:       src.Convergence,
		ContextRules:      src.ContextRules,
		Rollout:           src.Rollout,
		CreatedBy:         userUUID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to duplicate review workflow")
		return
	}
	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventReviewWorkflowChanged, wsID, actorType, actorID, map[string]any{
		"workflow_id": uuidToString(copied.ID),
		"action":      "created",
	})
	writeJSON(w, http.StatusCreated, h.reviewWorkflowToResponse(copied))
}

func (h *Handler) DeleteReviewWorkflow(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	wfUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	workflows, err := h.Queries.ListReviewWorkflows(r.Context(), wsUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list review workflows")
		return
	}
	if len(workflows) <= 1 {
		writeError(w, http.StatusBadRequest, "cannot delete the last review workflow in the workspace")
		return
	}

	_ = h.Queries.DeleteReviewFindingsByWorkflow(r.Context(), db.DeleteReviewFindingsByWorkflowParams{
		WorkspaceID: wsUUID,
		WorkflowID:  wfUUID,
	})
	_ = h.Queries.DeleteReviewApprovalsByWorkflow(r.Context(), db.DeleteReviewApprovalsByWorkflowParams{
		WorkspaceID: wsUUID,
		WorkflowID:  wfUUID,
	})
	_ = h.Queries.DeleteReviewItemsByWorkflow(r.Context(), db.DeleteReviewItemsByWorkflowParams{
		WorkspaceID: wsUUID,
		WorkflowID:  wfUUID,
	})
	_ = h.Queries.DeleteReviewEvalCasesByWorkflow(r.Context(), db.DeleteReviewEvalCasesByWorkflowParams{
		WorkspaceID: wsUUID,
		WorkflowID:  wfUUID,
	})
	_ = h.Queries.DeleteReviewEvalRunsByWorkflow(r.Context(), db.DeleteReviewEvalRunsByWorkflowParams{
		WorkspaceID: wsUUID,
		WorkflowID:  wfUUID,
	})
	if err := h.Queries.DeleteReviewWorkflow(r.Context(), db.DeleteReviewWorkflowParams{
		ID:          wfUUID,
		WorkspaceID: wsUUID,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to delete review workflow")
		return
	}

	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventReviewWorkflowChanged, wsID, actorType, actorID, map[string]any{
		"workflow_id": uuidToString(wfUUID),
		"action":      "deleted",
	})
	w.WriteHeader(http.StatusNoContent)
}

type submitReviewItemRequest struct {
	WorkflowID        string   `json:"workflow_id"`
	Title             string   `json:"title"`
	Summary           string   `json:"summary"`
	AuthorName        string   `json:"author_name"`
	AuthorType        string   `json:"author_type"`
	OwnerName         string   `json:"owner_name"`
	TrustedAuthor     bool     `json:"trusted_author"`
	BehindFeatureFlag bool     `json:"behind_feature_flag"`
	ChangedPaths      []string `json:"changed_paths"`
	PrURL             *string  `json:"pr_url"`
	SourceIssueID     *string  `json:"source_issue_id"`
	DispatchAgents    *bool    `json:"dispatch_agents"`
}

func (h *Handler) SubmitReviewItem(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	var req submitReviewItemRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	wfUUID, ok := parseUUIDOrBadRequest(w, req.WorkflowID, "workflow_id")
	if !ok {
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          wfUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}

	userID := requestUserID(r)
	userUUID := pgtype.UUID{}
	if userID != "" {
		userUUID = parseUUID(userID)
	}

	dispatch := true
	if req.DispatchAgents != nil {
		dispatch = *req.DispatchAgents
	}

	item, err := h.createAndMaybeDispatchReviewItem(r, wsUUID, wf, req, userUUID, dispatch)
	if err != nil {
		slog.Warn("submit review item failed", "error", err)
		writeError(w, http.StatusInternalServerError, "failed to submit review item")
		return
	}

	findings, _ := h.Queries.ListReviewFindingsByItem(r.Context(), db.ListReviewFindingsByItemParams{
		ReviewItemID: item.ID,
		WorkspaceID:  wsUUID,
	})
	approvals, _ := h.Queries.ListReviewApprovalsByItem(r.Context(), db.ListReviewApprovalsByItemParams{
		ReviewItemID: item.ID,
		WorkspaceID:  wsUUID,
	})
	writeJSON(w, http.StatusCreated, reviewItemToResponse(item, findings, approvals))
}

func (h *Handler) createAndMaybeDispatchReviewItem(
	r *http.Request,
	wsUUID pgtype.UUID,
	wf db.ReviewWorkflow,
	req submitReviewItemRequest,
	actorUserID pgtype.UUID,
	dispatch bool,
) (db.ReviewItem, error) {
	count, _ := h.Queries.CountReviewItemsInWorkspace(r.Context(), wsUUID)
	prefix := "REV"
	switch wf.Domain {
	case "docs":
		prefix = "DOC"
	case "release":
		prefix = "REL"
	case "design":
		prefix = "UI"
	}
	identifier := fmt.Sprintf("%s-%d", prefix, 1001+count)

	authorType := req.AuthorType
	if authorType != "human" && authorType != "agent" {
		authorType = "agent"
	}
	authorName := strings.TrimSpace(req.AuthorName)
	if authorName == "" {
		authorName = "AI Agent"
	}
	ownerName := strings.TrimSpace(req.OwnerName)
	if ownerName == "" {
		ownerName = authorName
	}
	paths := make([]string, 0, len(req.ChangedPaths))
	for _, p := range req.ChangedPaths {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			paths = append(paths, trimmed)
		}
	}
	if len(paths) == 0 {
		paths = []string{"src/index.ts"}
	}
	pathsBytes, _ := json.Marshal(paths)

	var prURL pgtype.Text
	if req.PrURL != nil && strings.TrimSpace(*req.PrURL) != "" {
		prURL = pgtype.Text{String: strings.TrimSpace(*req.PrURL), Valid: true}
	}
	var srcIssue pgtype.UUID
	if req.SourceIssueID != nil && strings.TrimSpace(*req.SourceIssueID) != "" {
		if parsed, err := parseUUIDSafe(*req.SourceIssueID); err == nil {
			srcIssue = parsed
		}
	}

	created, err := h.Queries.CreateReviewItem(r.Context(), db.CreateReviewItemParams{
		WorkspaceID:       wsUUID,
		WorkflowID:        wf.ID,
		Identifier:        identifier,
		Title:             strings.TrimSpace(req.Title),
		Summary:           strings.TrimSpace(req.Summary),
		Domain:            wf.Domain,
		AuthorName:        authorName,
		AuthorType:        authorType,
		OwnerName:         ownerName,
		TrustedAuthor:     req.TrustedAuthor,
		BehindFeatureFlag: req.BehindFeatureFlag,
		ChangedPaths:      pathsBytes,
		PrUrl:             prURL,
		SourceIssueID:     srcIssue,
		Revision:          1,
		Round:             1,
		Status:            "in_review",
		LayerResults:      []byte("[]"),
		HumanWaitMinutes:  0,
		CausedIncident:    false,
	})
	if err != nil {
		return db.ReviewItem{}, err
	}

	if dispatch {
		return h.ReviewService.DispatchReviewExecution(r.Context(), wf, created, actorUserID)
	}
	recomputed, err := h.ReviewService.RecomputeItemState(r.Context(), wf, created)
	if err != nil {
		return created, nil
	}
	return recomputed, nil
}

func (h *Handler) DispatchReviewItemRound(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	itemUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	item, err := h.Queries.GetReviewItem(r.Context(), db.GetReviewItemParams{
		ID:          itemUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review item not found")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}

	item.Round++
	userUUID := pgtype.UUID{}
	if uid := requestUserID(r); uid != "" {
		userUUID = parseUUID(uid)
	}
	updated, err := h.ReviewService.DispatchReviewExecution(r.Context(), wf, item, userUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to dispatch review round")
		return
	}
	h.writeReviewItemFull(w, r, wsUUID, updated)
}

func (h *Handler) PushReviewItemRevision(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	itemUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	item, err := h.Queries.GetReviewItem(r.Context(), db.GetReviewItemParams{
		ID:          itemUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review item not found")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}

	item.Revision++
	item.Round++
	userUUID := pgtype.UUID{}
	if uid := requestUserID(r); uid != "" {
		userUUID = parseUUID(uid)
	}
	updated, err := h.ReviewService.DispatchReviewExecution(r.Context(), wf, item, userUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to push revision")
		return
	}
	h.writeReviewItemFull(w, r, wsUUID, updated)
}

type resolveFindingRequest struct {
	Resolution     string  `json:"resolution"`
	ResolutionNote *string `json:"resolution_note"`
}

func (h *Handler) ResolveReviewFinding(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	itemUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	findingUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "findingId"), "findingId")
	if !ok {
		return
	}
	var req resolveFindingRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	switch req.Resolution {
	case "open", "fixed", "resolved_with_reason", "false_positive", "intentional", "ignored":
	default:
		writeError(w, http.StatusBadRequest, "invalid resolution")
		return
	}
	var note pgtype.Text
	if req.ResolutionNote != nil {
		note = pgtype.Text{String: strings.TrimSpace(*req.ResolutionNote), Valid: true}
	}
	if _, err := h.Queries.UpdateReviewFindingResolution(r.Context(), db.UpdateReviewFindingResolutionParams{
		ID:             findingUUID,
		WorkspaceID:    wsUUID,
		Resolution:     req.Resolution,
		ResolutionNote: note,
	}); err != nil {
		writeError(w, http.StatusNotFound, "finding not found")
		return
	}

	item, err := h.Queries.GetReviewItem(r.Context(), db.GetReviewItemParams{
		ID:          itemUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review item not found")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}
	updated, err := h.ReviewService.RecomputeItemState(r.Context(), wf, item)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to recompute review item")
		return
	}
	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventReviewItemChanged, wsID, actorType, actorID, map[string]any{
		"review_item_id": uuidToString(updated.ID),
		"workflow_id":    uuidToString(wf.ID),
	})
	h.writeReviewItemFull(w, r, wsUUID, updated)
}

type approveReviewItemRequest struct {
	ApproverName string  `json:"approver_name"`
	Note         *string `json:"note"`
}

func (h *Handler) ApproveReviewItem(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	itemUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	userID := requestUserID(r)
	actorType, actorID := h.resolveActor(r, userID, wsID)
	// Hard invariant from Anthropic's model: an agent/bot approval never fills a human slot.
	if actorType == "agent" {
		writeError(w, http.StatusForbidden, "agent approvals cannot satisfy required human approval slots")
		return
	}

	var req approveReviewItemRequest
	_ = json.NewDecoder(r.Body).Decode(&req)

	item, err := h.Queries.GetReviewItem(r.Context(), db.GetReviewItemParams{
		ID:          itemUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review item not found")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}

	approverName := strings.TrimSpace(req.ApproverName)
	var approverUUID pgtype.UUID
	if userID != "" {
		approverUUID = parseUUID(userID)
		if approverName == "" {
			if u, uErr := h.Queries.GetUser(r.Context(), approverUUID); uErr == nil && strings.TrimSpace(u.Name) != "" {
				approverName = u.Name
			}
		}
	}
	if approverName == "" {
		approverName = "Team Reviewer"
	}

	var note pgtype.Text
	if req.Note != nil && strings.TrimSpace(*req.Note) != "" {
		note = pgtype.Text{String: strings.TrimSpace(*req.Note), Valid: true}
	}
	if _, err := h.Queries.CreateReviewApproval(r.Context(), db.CreateReviewApprovalParams{
		WorkspaceID:  wsUUID,
		ReviewItemID: item.ID,
		ApproverID:   approverUUID,
		ApproverName: approverName,
		Revision:     item.Revision,
		Note:         note,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to record approval")
		return
	}

	updated, err := h.ReviewService.RecomputeItemState(r.Context(), wf, item)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to recompute review item")
		return
	}
	h.publish(protocol.EventReviewItemChanged, wsID, actorType, actorID, map[string]any{
		"review_item_id": uuidToString(updated.ID),
		"workflow_id":    uuidToString(wf.ID),
	})
	h.writeReviewItemFull(w, r, wsUUID, updated)
}

func (h *Handler) ShipReviewItem(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	itemUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	item, err := h.Queries.GetReviewItem(r.Context(), db.GetReviewItemParams{
		ID:          itemUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review item not found")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          item.WorkflowID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}
	checked, err := h.ReviewService.RecomputeItemState(r.Context(), wf, item)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to verify approval gate")
		return
	}
	if checked.Status != "ready" {
		writeError(w, http.StatusConflict, "review item has unsatisfied gates or open findings")
		return
	}

	userUUID := pgtype.UUID{}
	if uid := requestUserID(r); uid != "" {
		userUUID = parseUUID(uid)
	}
	shipped, err := h.ReviewService.DeliverReviewItem(r.Context(), wf, checked, userUUID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to mark review item shipped")
		return
	}
	h.writeReviewItemFull(w, r, wsUUID, shipped)
}

type rollbackReviewItemRequest struct {
	AddToEvalSet bool `json:"add_to_eval_set"`
}

func (h *Handler) RollbackReviewItem(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	itemUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	var req rollbackReviewItemRequest
	_ = json.NewDecoder(r.Body).Decode(&req)

	item, err := h.Queries.GetReviewItem(r.Context(), db.GetReviewItemParams{
		ID:          itemUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review item not found")
		return
	}

	userID := requestUserID(r)
	userUUID := pgtype.UUID{}
	if userID != "" {
		userUUID = parseUUID(userID)
	}
	rollbackIssueID, rbErr := h.ReviewService.CreateRollbackIssue(r.Context(), wsUUID, userUUID, item)
	if rbErr != nil {
		slog.Warn("create rollback issue failed", "review_item_id", uuidToString(item.ID), "error", rbErr)
	}

	var layerResults []service.ReviewLayerRunResult
	_ = json.Unmarshal(item.LayerResults, &layerResults)
	summary := "已触发一键回滚并创建回滚跟踪任务"
	if req.AddToEvalSet {
		summary = "已触发一键回滚、创建回滚任务并沉淀至回归评测集"
	}
	found := false
	for i := range layerResults {
		if layerResults[i].LayerID == "rollout_recovery" {
			layerResults[i].Status = "failed"
			layerResults[i].Summary = summary
			found = true
		}
	}
	if !found {
		layerResults = append(layerResults, service.ReviewLayerRunResult{
			LayerID: "rollout_recovery",
			Status:  "failed",
			Summary: summary,
		})
	}
	layersBytes, _ := json.Marshal(layerResults)

	reverted, err := h.Queries.UpdateReviewItemState(r.Context(), db.UpdateReviewItemStateParams{
		ID:              item.ID,
		WorkspaceID:     wsUUID,
		Revision:        item.Revision,
		Round:           item.Round,
		Status:          "reverted",
		LayerResults:    layersBytes,
		AiReviewIssueID: item.AiReviewIssueID,
		AiReviewTaskID:  item.AiReviewTaskID,
		TestIssueID:     item.TestIssueID,
		TestTaskID:      item.TestTaskID,
		RollbackIssueID: rollbackIssueID,
		CausedIncident:  true,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to rollback review item")
		return
	}

	actorType, actorID := h.resolveActor(r, userID, wsID)
	if req.AddToEvalSet {
		_, _ = h.Queries.CreateReviewEvalCase(r.Context(), db.CreateReviewEvalCaseParams{
			WorkspaceID:           wsUUID,
			WorkflowID:            item.WorkflowID,
			Title:                 "回归防线：" + item.Title,
			SourceRef:             item.Identifier + " (Revert)",
			Domain:                item.Domain,
			ExpectedLayer:         "ai_review",
			MinDepthRequired:      "deep",
			RequiresSecurityLayer: false,
			RequiresEvidenceRule:  true,
			VerifiedBy:            item.OwnerName,
			LastPassed:            false,
		})
		h.publish(protocol.EventReviewEvalChanged, wsID, actorType, actorID, map[string]any{
			"workflow_id": uuidToString(item.WorkflowID),
		})
	}

	if reverted.SourceIssueID.Valid {
		h.ReviewService.TransitionSourceIssueStatus(r.Context(), wsUUID, reverted.SourceIssueID, userUUID, "todo")
	}
	rbPayload := map[string]any{
		"review_item_id": uuidToString(reverted.ID),
		"workflow_id":    uuidToString(item.WorkflowID),
	}
	if reverted.SourceIssueID.Valid {
		rbPayload["source_issue_id"] = uuidToString(reverted.SourceIssueID)
	}
	h.publish(protocol.EventReviewItemChanged, wsID, actorType, actorID, rbPayload)
	h.writeReviewItemFull(w, r, wsUUID, reverted)
}

type addReviewEvalCaseRequest struct {
	WorkflowID       string `json:"workflow_id"`
	Title            string `json:"title"`
	SourceRef        string `json:"source_ref"`
	ExpectedLayer    string `json:"expected_layer"`
	MinDepthRequired string `json:"min_depth_required"`
	VerifiedBy       string `json:"verified_by"`
}

func (h *Handler) CreateReviewEvalCase(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	var req addReviewEvalCaseRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	wfUUID, ok := parseUUIDOrBadRequest(w, req.WorkflowID, "workflow_id")
	if !ok {
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          wfUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}

	layer := req.ExpectedLayer
	if layer == "" {
		layer = "ai_review"
	}
	minDepth := req.MinDepthRequired
	if minDepth == "" {
		minDepth = "standard"
	}
	created, err := h.Queries.CreateReviewEvalCase(r.Context(), db.CreateReviewEvalCaseParams{
		WorkspaceID:           wsUUID,
		WorkflowID:            wfUUID,
		Title:                 title,
		SourceRef:             strings.TrimSpace(req.SourceRef),
		Domain:                wf.Domain,
		ExpectedLayer:         layer,
		MinDepthRequired:      minDepth,
		RequiresSecurityLayer: layer == "security_review",
		RequiresEvidenceRule:  true,
		VerifiedBy:            strings.TrimSpace(req.VerifiedBy),
		LastPassed:            evalCasePassesWorkflow(layer, minDepth, layer == "security_review", true, wf),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create eval case")
		return
	}
	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventReviewEvalChanged, wsID, actorType, actorID, map[string]any{
		"workflow_id": uuidToString(wfUUID),
	})
	writeJSON(w, http.StatusCreated, reviewEvalCaseToResponse(created))
}

func (h *Handler) RunReviewEvalSuite(w http.ResponseWriter, r *http.Request) {
	wsID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, wsID, "workspace_id")
	if !ok {
		return
	}
	wfUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "id")
	if !ok {
		return
	}
	wf, err := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
		ID:          wfUUID,
		WorkspaceID: wsUUID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "review workflow not found")
		return
	}
	cases, err := h.Queries.ListReviewEvalCasesByWorkflow(r.Context(), db.ListReviewEvalCasesByWorkflowParams{
		WorkspaceID: wsUUID,
		WorkflowID:  wfUUID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load eval cases")
		return
	}

	var passed int32
	for _, c := range cases {
		ok := evalCasePassesWorkflow(c.ExpectedLayer, c.MinDepthRequired, c.RequiresSecurityLayer, c.RequiresEvidenceRule, wf)
		if ok {
			passed++
		}
		_ = h.Queries.UpdateReviewEvalCaseLastPassed(r.Context(), db.UpdateReviewEvalCaseLastPassedParams{
			ID:          c.ID,
			WorkspaceID: wsUUID,
			LastPassed:  ok,
		})
	}
	total := int32(len(cases))
	scorePct := int32(100)
	if total > 0 {
		scorePct = (passed * 100) / total
	}
	var aiCfg service.ReviewAiConfig
	_ = json.Unmarshal(wf.AiReview, &aiCfg)
	depth := aiCfg.Depth
	if depth == "" {
		depth = "standard"
	}

	run, err := h.Queries.CreateReviewEvalRun(r.Context(), db.CreateReviewEvalRunParams{
		WorkspaceID:   wsUUID,
		WorkflowID:    wfUUID,
		Passed:        passed,
		Total:         total,
		ScorePct:      scorePct,
		DepthSnapshot: depth,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to record eval run")
		return
	}
	actorType, actorID := h.resolveActor(r, requestUserID(r), wsID)
	h.publish(protocol.EventReviewEvalChanged, wsID, actorType, actorID, map[string]any{
		"workflow_id": uuidToString(wfUUID),
	})
	writeJSON(w, http.StatusCreated, reviewEvalRunToResponse(run))
}

// HandleReviewWebhook accepts GitHub pull_request webhooks or generic JSON
// payloads at POST /api/webhooks/reviews/{token} and immediately dispatches
// both Code Review Expert and Browser Functional Tester agents.
func (h *Handler) HandleReviewWebhook(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(chi.URLParam(r, "token"))
	if token == "" {
		writeError(w, http.StatusNotFound, "webhook not found")
		return
	}
	wf, err := h.Queries.GetReviewWorkflowByWebhookToken(r.Context(), token)
	if err != nil {
		writeError(w, http.StatusNotFound, "webhook not found")
		return
	}
	if wf.Status != "active" {
		writeError(w, http.StatusConflict, "review workflow is paused")
		return
	}

	var raw map[string]any
	if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	req := submitReviewItemRequest{
		WorkflowID:    uuidToString(wf.ID),
		TrustedAuthor: true,
	}

	// Support GitHub pull_request webhook shape automatically.
	if pr, ok := raw["pull_request"].(map[string]any); ok {
		req.Title, _ = pr["title"].(string)
		req.Summary, _ = pr["body"].(string)
		if htmlURL, ok := pr["html_url"].(string); ok && htmlURL != "" {
			req.PrURL = &htmlURL
		}
		if user, ok := pr["user"].(map[string]any); ok {
			req.AuthorName, _ = user["login"].(string)
		}
		req.AuthorType = "human"
		req.OwnerName = req.AuthorName
	} else {
		req.Title, _ = raw["title"].(string)
		req.Summary, _ = raw["summary"].(string)
		req.AuthorName, _ = raw["author_name"].(string)
		req.AuthorType, _ = raw["author_type"].(string)
		req.OwnerName, _ = raw["owner_name"].(string)
		if prURL, ok := raw["pr_url"].(string); ok && prURL != "" {
			req.PrURL = &prURL
		}
		if trusted, ok := raw["trusted_author"].(bool); ok {
			req.TrustedAuthor = trusted
		}
		if flag, ok := raw["behind_feature_flag"].(bool); ok {
			req.BehindFeatureFlag = flag
		}
		if list, ok := raw["changed_paths"].([]any); ok {
			for _, v := range list {
				if s, ok := v.(string); ok {
					req.ChangedPaths = append(req.ChangedPaths, s)
				}
			}
		}
	}

	if strings.TrimSpace(req.Title) == "" {
		req.Title = "Webhook Review Trigger"
	}

	item, err := h.createAndMaybeDispatchReviewItem(r, wf.WorkspaceID, wf, req, pgtype.UUID{}, true)
	if err != nil {
		slog.Warn("review webhook dispatch failed", "workflow_id", uuidToString(wf.ID), "error", err)
		writeError(w, http.StatusInternalServerError, "failed to dispatch review webhook")
		return
	}
	h.writeReviewItemFull(w, r, wf.WorkspaceID, item)
}

func (h *Handler) writeReviewItemFull(w http.ResponseWriter, r *http.Request, wsUUID pgtype.UUID, item db.ReviewItem) {
	findings, _ := h.Queries.ListReviewFindingsByItem(r.Context(), db.ListReviewFindingsByItemParams{
		ReviewItemID: item.ID,
		WorkspaceID:  wsUUID,
	})
	approvals, _ := h.Queries.ListReviewApprovalsByItem(r.Context(), db.ListReviewApprovalsByItemParams{
		ReviewItemID: item.ID,
		WorkspaceID:  wsUUID,
	})
	writeJSON(w, http.StatusOK, reviewItemToResponse(item, findings, approvals))
}

type IssueReviewsPayload struct {
	Workflow      ReviewWorkflowResponse `json:"workflow"`
	Items         []ReviewItemResponse   `json:"items"`
	BuiltinAgents struct {
		CodeReviewExpert ReviewBuiltinAgentSummary `json:"code_review_expert"`
		BrowserTester    ReviewBuiltinAgentSummary `json:"browser_tester"`
	} `json:"builtin_agents"`
}

// GetReviewsByIssue returns all review runs linked to a work issue
// (source_issue_id), along with the workspace's active review workflow and
// the two protected built-in review agents.
func (h *Handler) GetReviewsByIssue(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "issueId"))
	if !ok {
		return
	}
	wsUUID := issue.WorkspaceID
	userUUID := pgtype.UUID{}
	if uid := requestUserID(r); uid != "" {
		userUUID = parseUUID(uid)
	}

	agents, workflows, err := h.ReviewService.EnsureWorkspaceReviewDefaults(r.Context(), wsUUID, userUUID)
	if err != nil || len(workflows) == 0 {
		writeError(w, http.StatusInternalServerError, "failed to prepare review defaults")
		return
	}
	activeWf := workflows[0]

	items, err := h.Queries.ListReviewItemsBySourceIssue(r.Context(), db.ListReviewItemsBySourceIssueParams{
		WorkspaceID:   wsUUID,
		SourceIssueID: issue.ID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load issue reviews")
		return
	}

	if len(items) > 0 {
		if matchedWf, wfErr := h.Queries.GetReviewWorkflow(r.Context(), db.GetReviewWorkflowParams{
			ID:          items[0].WorkflowID,
			WorkspaceID: wsUUID,
		}); wfErr == nil {
			activeWf = matchedWf
		}
	}

	respItems := make([]ReviewItemResponse, 0, len(items))
	for _, it := range items {
		findings, _ := h.Queries.ListReviewFindingsByItem(r.Context(), db.ListReviewFindingsByItemParams{
			ReviewItemID: it.ID,
			WorkspaceID:  wsUUID,
		})
		approvals, _ := h.Queries.ListReviewApprovalsByItem(r.Context(), db.ListReviewApprovalsByItemParams{
			ReviewItemID: it.ID,
			WorkspaceID:  wsUUID,
		})
		respItems = append(respItems, reviewItemToResponse(it, findings, approvals))
	}

	var payload IssueReviewsPayload
	payload.Workflow = h.reviewWorkflowToResponse(activeWf)
	payload.Items = respItems
	payload.BuiltinAgents.CodeReviewExpert = reviewBuiltinAgentSummary(agents.CodeReviewExpert)
	payload.BuiltinAgents.BrowserTester = reviewBuiltinAgentSummary(agents.BrowserTester)
	writeJSON(w, http.StatusOK, payload)
}

// StartReviewForIssue creates a new review item linked to a completed work
// issue, transitions that work issue to "in_review", and immediately dispatches
// both protected built-in agents (代码审核专家 and 浏览器功能测试助手) in parallel.
func (h *Handler) StartReviewForIssue(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "issueId"))
	if !ok {
		return
	}
	wsUUID := issue.WorkspaceID
	wsID := uuidToString(wsUUID)
	userID := requestUserID(r)
	userUUID := pgtype.UUID{}
	if userID != "" {
		userUUID = parseUUID(userID)
	}

	_, workflows, err := h.ReviewService.EnsureWorkspaceReviewDefaults(r.Context(), wsUUID, userUUID)
	if err != nil || len(workflows) == 0 {
		writeError(w, http.StatusInternalServerError, "failed to prepare review defaults")
		return
	}
	wf := workflows[0]

	ownerName := "Workspace Member"
	if userUUID.Valid {
		if u, uErr := h.Queries.GetUser(r.Context(), userUUID); uErr == nil && strings.TrimSpace(u.Name) != "" {
			ownerName = u.Name
		}
	}
	authorType := "human"
	authorName := ownerName
	if issue.AssigneeType.Valid && issue.AssigneeType.String == "agent" && issue.AssigneeID.Valid {
		authorType = "agent"
		if ag, agErr := h.Queries.GetAgent(r.Context(), issue.AssigneeID); agErr == nil && strings.TrimSpace(ag.Name) != "" {
			authorName = ag.Name
		}
	}

	summary := strings.TrimSpace(issue.Description.String)
	if summary == "" {
		summary = fmt.Sprintf("针对工作任务「%s」发起的自动审核与功能测试。", issue.Title)
	} else if len(summary) > 1200 {
		summary = summary[:1200] + "..."
	}

	sourceIssueStr := uuidToString(issue.ID)
	dispatchTrue := true
	req := submitReviewItemRequest{
		WorkflowID:        uuidToString(wf.ID),
		Title:             issue.Title,
		Summary:           summary,
		AuthorName:        authorName,
		AuthorType:        authorType,
		OwnerName:         ownerName,
		TrustedAuthor:     true,
		BehindFeatureFlag: false,
		ChangedPaths:      []string{},
		SourceIssueID:     &sourceIssueStr,
		DispatchAgents:    &dispatchTrue,
	}

	// Transition the work issue into "in_review" so it immediately appears in
	// the "审核中" view and shows its active review state.
	h.ReviewService.TransitionSourceIssueStatus(r.Context(), wsUUID, issue.ID, userUUID, "in_review")

	created, err := h.createAndMaybeDispatchReviewItem(r, wsUUID, wf, req, userUUID, true)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create review for issue")
		return
	}

	actorType, actorID := h.resolveActor(r, userID, wsID)
	h.publish(protocol.EventReviewItemChanged, wsID, actorType, actorID, map[string]any{
		"review_item_id":  uuidToString(created.ID),
		"workflow_id":     uuidToString(wf.ID),
		"source_issue_id": sourceIssueStr,
	})
	h.writeReviewItemFull(w, r, wsUUID, created)
}

func evalCasePassesWorkflow(
	expectedLayer string,
	minDepth string,
	requiresSecurity bool,
	requiresEvidence bool,
	wf db.ReviewWorkflow,
) bool {
	var layers []service.ReviewLayerConfig
	_ = json.Unmarshal(wf.Layers, &layers)
	var aiCfg service.ReviewAiConfig
	_ = json.Unmarshal(wf.AiReview, &aiCfg)

	enabled := func(id string) bool {
		for _, l := range layers {
			if l.ID == id {
				return l.Enabled
			}
		}
		return false
	}

	if !enabled(expectedLayer) {
		return false
	}
	if requiresSecurity && !enabled("security_review") {
		return false
	}
	if requiresEvidence && !aiCfg.RequireEvidence {
		return false
	}
	rank := map[string]int{"quick": 1, "standard": 2, "deep": 3}
	if expectedLayer == "ai_review" && rank[aiCfg.Depth] < rank[minDepth] {
		return false
	}
	return true
}

func parseUUIDSafe(s string) (pgtype.UUID, error) {
	var u pgtype.UUID
	err := u.Scan(strings.TrimSpace(s))
	return u, err
}
