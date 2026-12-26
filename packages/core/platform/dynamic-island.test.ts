// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InboxItem } from "../types";
import {
  classifyDynamicIslandInboxItem,
  notifyDynamicIslandFromInbox,
  type DynamicIslandAlertPayload,
} from "./dynamic-island";

function makeInboxItem(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: "inbox-1",
    workspace_id: "ws-1",
    recipient_type: "member",
    recipient_id: "user-1",
    actor_type: "agent",
    actor_id: "agent-1",
    type: "status_changed",
    severity: "info",
    issue_id: "issue-1",
    issue_identifier: "DION-9",
    title: "Add desktop dynamic island",
    body: null,
    issue_status: "in_review",
    read: false,
    archived: false,
    created_at: "2026-12-26T03:00:00Z",
    details: null,
    ...overrides,
  };
}

describe("classifyDynamicIslandInboxItem", () => {
  it("classifies agent_question as needs_attention with question reason", () => {
    const result = classifyDynamicIslandInboxItem(
      makeInboxItem({
        type: "agent_question",
        severity: "action_required",
        body: "Should we anchor at top center?",
      }),
      "dione-dhju",
    );

    expect(result).toEqual<DynamicIslandAlertPayload>({
      slug: "dione-dhju",
      itemId: "inbox-1",
      issueKey: "issue-1",
      issueIdentifier: "DION-9",
      kind: "needs_attention",
      reason: "question",
      title: "Add desktop dynamic island",
      body: "Should we anchor at top center?",
      createdAt: "2026-12-26T03:00:00Z",
    });
  });

  it("classifies blocked status and agent_blocked as needs_attention", () => {
    const byStatus = classifyDynamicIslandInboxItem(
      makeInboxItem({
        type: "status_changed",
        details: { from: "in_progress", to: "blocked" },
        issue_status: "blocked",
      }),
      "dione-dhju",
    );
    expect(byStatus?.kind).toBe("needs_attention");
    expect(byStatus?.reason).toBe("blocked");

    const byType = classifyDynamicIslandInboxItem(
      makeInboxItem({
        type: "agent_blocked",
        severity: "action_required",
      }),
      "dione-dhju",
    );
    expect(byType?.kind).toBe("needs_attention");
    expect(byType?.reason).toBe("blocked");
  });

  it("classifies task_failed, mentions, pending_review, review_requested, and app actions as needs_attention", () => {
    const cases: Array<[Partial<InboxItem>, DynamicIslandAlertPayload["reason"]]> = [
      [{ type: "task_failed", severity: "action_required" }, "task_failed"],
      [{ type: "mentioned" }, "mentioned"],
      [{ type: "doc_mentioned", issue_id: null, issue_identifier: null }, "mentioned"],
      [{ type: "review_requested" }, "review_requested"],
      [
        { type: "status_changed", details: { from: "in_progress", to: "pending_review" } },
        "pending_review",
      ],
      [{ type: "app_action_requested", severity: "action_required" }, "app_action"],
      [{ type: "app_connect_requested", severity: "action_required" }, "app_action"],
      [{ type: "issue_assigned", severity: "action_required" }, "assigned"],
    ];

    for (const [overrides, expectedReason] of cases) {
      const result = classifyDynamicIslandInboxItem(makeInboxItem(overrides), "ws-slug");
      expect(result?.kind).toBe("needs_attention");
      expect(result?.reason).toBe(expectedReason);
    }
  });

  it("classifies done, in_review, agent_completed, task_completed, children_done, blockers_done, and quick_create_done as completed", () => {
    const cases: Array<[Partial<InboxItem>, DynamicIslandAlertPayload["reason"]]> = [
      [{ type: "status_changed", details: { from: "in_review", to: "done" }, issue_status: "done" }, "issue_done"],
      [{ type: "status_changed", details: { from: "in_progress", to: "in_review" }, issue_status: "in_review" }, "ready_for_review"],
      [{ type: "agent_completed" }, "task_completed"],
      [{ type: "task_completed" }, "task_completed"],
      [{ type: "children_done" }, "children_done"],
      [{ type: "blockers_done" }, "blockers_done"],
      [{ type: "quick_create_done" }, "quick_create_done"],
    ];

    for (const [overrides, expectedReason] of cases) {
      const result = classifyDynamicIslandInboxItem(makeInboxItem(overrides), "ws-slug");
      expect(result?.kind).toBe("completed");
      expect(result?.reason).toBe(expectedReason);
    }
  });

  it("ignores routine non-intervention, non-completion inbox events", () => {
    const ignored: Partial<InboxItem>[] = [
      { type: "status_changed", details: { from: "todo", to: "in_progress" } },
      { type: "status_changed", details: { from: "backlog", to: "todo" } },
      { type: "status_changed", details: { from: "in_progress", to: "cancelled" } },
      { type: "priority_changed" },
      { type: "due_date_changed" },
      { type: "start_date_changed" },
      { type: "reaction_added" },
      { type: "new_comment" },
      { type: "issue_created" },
      { type: "issue_subscribed" },
      { type: "assignee_changed" },
      { type: "unassigned" },
    ];

    for (const overrides of ignored) {
      expect(classifyDynamicIslandInboxItem(makeInboxItem(overrides), "ws-slug")).toBeNull();
    }
  });

  it("falls back to issue_title over stale title snapshot and item id when issue_id is absent", () => {
    const result = classifyDynamicIslandInboxItem(
      makeInboxItem({
        type: "agent_question",
        issue_id: null,
        issue_identifier: null,
        title: "Old title",
        issue_title: "Updated title",
      }),
      "ws-slug",
    );

    expect(result?.issueKey).toBe("inbox-1");
    expect(result?.issueIdentifier).toBeUndefined();
    expect(result?.title).toBe("Updated title");
  });

  it("truncates overly long title, body, and issue_identifier instead of dropping alerts", () => {
    const longTitle = "标".repeat(700);
    const longBody = "正".repeat(3_500);
    const longId = "DION-".padEnd(90, "9");

    const result = classifyDynamicIslandInboxItem(
      makeInboxItem({
        type: "agent_question",
        severity: "action_required",
        issue_identifier: longId,
        title: longTitle,
        body: longBody,
      }),
      "ws-slug",
    );

    expect(result).not.toBeNull();
    expect(result!.title.length).toBeLessThanOrEqual(512);
    expect(result!.title.endsWith("…")).toBe(true);
    expect(result!.body.length).toBeLessThanOrEqual(2_000);
    expect(result!.body.endsWith("…")).toBe(true);
    expect(result!.issueIdentifier!.length).toBeLessThanOrEqual(64);
  });
});

describe("notifyDynamicIslandFromInbox", () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).desktopAPI;
  });

  it("forwards classified alerts to desktopAPI.showDynamicIslandAlert", () => {
    const showDynamicIslandAlert = vi.fn();
    (globalThis as Record<string, unknown>).desktopAPI = {
      showDynamicIslandAlert,
    };

    const delivered = notifyDynamicIslandFromInbox(
      makeInboxItem({
        type: "status_changed",
        details: { from: "in_progress", to: "done" },
      }),
      "dione-dhju",
    );

    expect(delivered).toBe(true);
    expect(showDynamicIslandAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: "dione-dhju",
        itemId: "inbox-1",
        kind: "completed",
        reason: "issue_done",
      }),
    );
  });

  it("returns false and skips desktopAPI for non-qualifying events or web environments", () => {
    expect(
      notifyDynamicIslandFromInbox(
        makeInboxItem({ type: "agent_question" }),
        "dione-dhju",
      ),
    ).toBe(false);

    const showDynamicIslandAlert = vi.fn();
    (globalThis as Record<string, unknown>).desktopAPI = {
      showDynamicIslandAlert,
    };
    expect(
      notifyDynamicIslandFromInbox(
        makeInboxItem({ type: "priority_changed" }),
        "dione-dhju",
      ),
    ).toBe(false);
    expect(showDynamicIslandAlert).not.toHaveBeenCalled();
  });
});
