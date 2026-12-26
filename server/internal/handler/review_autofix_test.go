package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

func TestReviewAutoFixAndMaxRoundsEscalation(t *testing.T) {
	seedTestCatalog(t)
	resetDefaultWorkflow(t)

	wsUUID := parseUUID(testWorkspaceID)
	userUUID := parseUUID(testUserID)

	devAgentID := seededReadyAgentID(t)
	rtID := handlerTestRuntimeID(t)
	dbfx.Agent(t, "代码审核专家", rtID)
	dbfx.Agent(t, "浏览器功能测试助手", rtID)
	_, workflows, err := testHandler.ReviewService.EnsureWorkspaceReviewDefaults(t.Context(), wsUUID, userUUID)
	if err != nil || len(workflows) == 0 {
		t.Fatalf("EnsureWorkspaceReviewDefaults failed: %v", err)
	}
	wf := workflows[0]

	sourceIssueID := dbfx.Issue(t, "Auto-fix target issue", testutil.Cols{
		"status":        "in_review",
		"assignee_type": "agent",
		"assignee_id":   devAgentID,
	})
	srcUUID := parseUUID(sourceIssueID)

	aiResult, _ := json.Marshal(map[string]any{
		"output": "[IMPORTANT] 缺少边界校验 | apps/desktop/src/main/index.ts:10 | 需要校验参数",
	})
	testResult, _ := json.Marshal(map[string]any{
		"output": "验证通过，无阻塞问题",
	})

	// Round 1: blocked -> auto-fix enqueued, source issue moves to in_progress.
	aiIssueID := dbfx.Issue(t, "[代码审核] R1", testutil.Cols{"parent_issue_id": sourceIssueID, "status": "in_progress"})
	aiTaskID := createHandlerTestTaskForAgent(t, devAgentID)
	testIssueID := dbfx.Issue(t, "[功能测试] R1", testutil.Cols{"parent_issue_id": sourceIssueID, "status": "in_progress"})
	testTaskID := createHandlerTestTaskForAgent(t, devAgentID)

	layersBytes, _ := json.Marshal([]map[string]any{
		{"layerId": "ai_review", "status": "running", "summary": "running"},
		{"layerId": "security_review", "status": "running", "summary": "running"},
		{"layerId": "verification", "status": "running", "summary": "running"},
	})
	item, err := testHandler.Queries.CreateReviewItem(t.Context(), db.CreateReviewItemParams{
		WorkspaceID:     wsUUID,
		WorkflowID:      wf.ID,
		Identifier:      "TEST-1",
		Title:           "Auto-fix target issue",
		Summary:         "test",
		Domain:          "code",
		AuthorName:      "dev",
		AuthorType:      "agent",
		OwnerName:       "owner",
		TrustedAuthor:   true,
		ChangedPaths:    []byte("[]"),
		SourceIssueID:   srcUUID,
		Revision:        1,
		Round:           1,
		Status:          "in_review",
		LayerResults:    layersBytes,
		AiReviewIssueID: parseUUID(aiIssueID),
		AiReviewTaskID:  parseUUID(aiTaskID),
		TestIssueID:     parseUUID(testIssueID),
		TestTaskID:      parseUUID(testTaskID),
	})
	if err != nil {
		t.Fatalf("CreateReviewItem: %v", err)
	}

	testHandler.ReviewService.SyncReviewFromTask(t.Context(), db.AgentTaskQueue{
		ID:     parseUUID(testTaskID),
		Result: testResult,
	}, protocol.EventTaskCompleted)

	testHandler.ReviewService.SyncReviewFromTask(t.Context(), db.AgentTaskQueue{
		ID:     parseUUID(aiTaskID),
		Result: aiResult,
	}, protocol.EventTaskCompleted)

	gotStatus, _, _ := issueStatusAndAssignee(t, sourceIssueID)
	if gotStatus != "in_progress" {
		t.Fatalf("after Round 1 blocked review, source issue status = %q, want in_progress", gotStatus)
	}
	if n := taskCountFor(t, sourceIssueID, devAgentID); n < 1 {
		t.Fatalf("expected auto-fix task enqueued for devAgent, got %d", n)
	}

	// Agent submits fix -> status stays in_review and Round 2 is dispatched.
	fixReq := agentRequest(http.MethodPatch, "/api/issues/"+sourceIssueID, map[string]any{"status": "in_review"}, devAgentID, aiTaskID)
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(fixReq, "id", sourceIssueID)).Want(http.StatusOK)

	gotStatus, _, _ = issueStatusAndAssignee(t, sourceIssueID)
	if gotStatus != "in_review" {
		t.Fatalf("after auto-fix resubmission, source issue status = %q, want in_review", gotStatus)
	}
	refreshed, err := testHandler.Queries.GetReviewItem(t.Context(), db.GetReviewItemParams{ID: item.ID, WorkspaceID: wsUUID})
	if err != nil {
		t.Fatalf("GetReviewItem: %v", err)
	}
	if refreshed.Round != 2 {
		t.Fatalf("refreshed.Round = %d, want 2", refreshed.Round)
	}

	// Round 4 (> MaxRounds=3) fails -> escalate to human (status = blocked, no new auto-fix task).
	tasksBefore := taskCountFor(t, sourceIssueID, devAgentID)
	_, err = testHandler.Queries.UpdateReviewItemState(t.Context(), db.UpdateReviewItemStateParams{
		ID:              refreshed.ID,
		WorkspaceID:     wsUUID,
		Revision:        4,
		Round:           4,
		Status:          "in_review",
		LayerResults:    layersBytes,
		AiReviewIssueID: parseUUID(aiIssueID),
		AiReviewTaskID:  parseUUID(aiTaskID),
		TestIssueID:     parseUUID(testIssueID),
		TestTaskID:      parseUUID(testTaskID),
	})
	if err != nil {
		t.Fatalf("UpdateReviewItemState to round 4: %v", err)
	}
	_, _ = testHandler.Queries.UpdateIssueStatus(t.Context(), db.UpdateIssueStatusParams{
		ID:          srcUUID,
		Status:      "in_review",
		WorkspaceID: wsUUID,
	})

	testHandler.ReviewService.SyncReviewFromTask(t.Context(), db.AgentTaskQueue{
		ID:     parseUUID(testTaskID),
		Result: testResult,
	}, protocol.EventTaskCompleted)
	testHandler.ReviewService.SyncReviewFromTask(t.Context(), db.AgentTaskQueue{
		ID:     parseUUID(aiTaskID),
		Result: aiResult,
	}, protocol.EventTaskCompleted)

	gotStatus, _, _ = issueStatusAndAssignee(t, sourceIssueID)
	if gotStatus != "blocked" {
		t.Fatalf("after Round 4 (>3) blocked review, source issue status = %q, want blocked", gotStatus)
	}
	if tasksAfter := taskCountFor(t, sourceIssueID, devAgentID); tasksAfter != tasksBefore {
		t.Fatalf("round 4 should not enqueue auto-fix task: before=%d after=%d", tasksBefore, tasksAfter)
	}

	var escalationCount int
	err = testPool.QueryRow(t.Context(),
		`SELECT count(*) FROM comment WHERE issue_id = $1 AND content LIKE '%已超过最大自动修复次数限制（3 次），请人工介入%'`,
		srcUUID,
	).Scan(&escalationCount)
	if err != nil {
		t.Fatalf("query escalation comment: %v", err)
	}
	if escalationCount == 0 {
		t.Fatalf("expected human escalation comment on source issue")
	}
}
