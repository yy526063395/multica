// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DynamicIslandAlertPayload } from "../shared/dynamic-island";
import {
  applyDynamicIslandMousePassThrough,
  DynamicIslandPreferencesStore,
  DynamicIslandStateManager,
  isPointInsideDynamicIslandSurface,
  loadDynamicIslandPreferences,
  loadDynamicIslandPreferencesSync,
  saveDynamicIslandPreferences,
  supportsMousePassThroughForwarding,
} from "./dynamic-island";

function makeAlert(
  overrides: Partial<DynamicIslandAlertPayload> = {},
): DynamicIslandAlertPayload {
  return {
    slug: "dione-dhju",
    itemId: "item-1",
    issueKey: "issue-1",
    issueIdentifier: "DION-9",
    kind: "needs_attention",
    reason: "question",
    title: "Add desktop dynamic island",
    body: "Please confirm the default behavior.",
    createdAt: "2026-12-26T03:00:00Z",
    ...overrides,
  };
}

describe("DynamicIslandStateManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("never auto-expands on arrival, deduplicates by itemId, and preserves explicit expand/collapse", () => {
    const states: Array<{ count: number; mode: string }> = [];
    const manager = new DynamicIslandStateManager({
      onStateChange: (snapshot) => {
        states.push({ count: snapshot.items.length, mode: snapshot.mode });
      },
      onOpenItem: vi.fn(),
    });

    expect(manager.push(makeAlert())).toBe(true);
    expect(manager.push(makeAlert())).toBe(false); // duplicate itemId
    // Must stay compact (no auto-expand)
    expect(manager.getSnapshot().mode).toBe("compact");
    expect(manager.getSnapshot().items).toHaveLength(1);
    expect(manager.wasItemPresented("item-1")).toBe(true);

    manager.handleAction({ type: "set_expanded", expanded: true });
    expect(manager.getSnapshot().mode).toBe("expanded");

    vi.advanceTimersByTime(6_000);
    expect(manager.getSnapshot().mode).toBe("compact");
    // needs_attention remains visible in queue until acted on or dismissed
    vi.advanceTimersByTime(30_000);
    expect(manager.getSnapshot().items).toHaveLength(1);
    expect(states[0]).toEqual({ count: 1, mode: "compact" });
  });

  it("stays compact for completed items and auto-dismisses after timeout unless hovered", () => {
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
    });

    manager.push(
      makeAlert({
        itemId: "done-1",
        kind: "completed",
        reason: "issue_done",
      }),
    );
    // Completed items must NOT auto-expand; only needs_attention does.
    expect(manager.getSnapshot().mode).toBe("compact");

    // Hovering pauses auto-dismiss
    manager.handleAction({ type: "set_hover", hovering: true });
    vi.advanceTimersByTime(25_000);
    expect(manager.getSnapshot().items).toHaveLength(1);

    // Unhover resumes auto-dismiss
    manager.handleAction({ type: "set_hover", hovering: false });
    vi.advanceTimersByTime(20_000);
    expect(manager.getSnapshot().items).toHaveLength(0);
  });

  it("replaces an older pending alert for the same issueKey and invokes onOpenItem when opened", () => {
    const onOpenItem = vi.fn();
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem,
    });

    manager.push(makeAlert({ itemId: "item-1", issueKey: "issue-1", reason: "question" }));
    manager.push(
      makeAlert({
        itemId: "item-2",
        issueKey: "issue-1",
        kind: "completed",
        reason: "issue_done",
      }),
    );

    const snapshot = manager.getSnapshot();
    expect(snapshot.items).toHaveLength(1);
    expect(snapshot.items[0]?.itemId).toBe("item-2");

    manager.handleAction({ type: "open", itemId: "item-2" });
    expect(onOpenItem).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: "item-2", issueKey: "issue-1" }),
    );
    expect(manager.getSnapshot().items).toHaveLength(0);
  });

  it("respects enabled preference and clears state on disable or session reset", () => {
    const manager = new DynamicIslandStateManager({
      initialEnabled: false,
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
    });

    expect(manager.push(makeAlert())).toBe(false);
    expect(manager.getSnapshot().items).toHaveLength(0);

    manager.setEnabled(true);
    expect(manager.push(makeAlert({ itemId: "item-2" }))).toBe(true);
    expect(manager.getSnapshot().items).toHaveLength(1);

    manager.clearForSessionReset();
    expect(manager.getSnapshot().items).toHaveLength(0);
  });

  it("keeps hovering when expanding or dismissing with remaining items, and clears hover when pointer falls outside on collapse", () => {
    let pointerInside = true;
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
      isPointerInside: () => pointerInside,
    });

    manager.push(
      makeAlert({ itemId: "done-1", issueKey: "issue-done-1", kind: "completed", reason: "issue_done" }),
    );
    manager.push(
      makeAlert({ itemId: "attn-1", issueKey: "issue-attn-1", kind: "needs_attention", reason: "question" }),
    );

    // Move to compact, hover, then click to expand: cursor is still inside -> stay hovering
    manager.handleAction({ type: "set_expanded", expanded: false });
    manager.handleAction({ type: "set_hover", hovering: true });
    manager.handleAction({ type: "set_expanded", expanded: true });
    expect(manager.getSnapshot().mode).toBe("expanded");
    expect(manager.isHovering()).toBe(true);

    // Dismissing one item while another remains and cursor stays inside -> stay hovering
    manager.handleAction({ type: "dismiss", itemId: "attn-1" });
    expect(manager.getSnapshot().items).toHaveLength(1);
    expect(manager.isHovering()).toBe(true);

    // Collapsing when pointer is now outside the shrunken compact pill -> clears hover & resumes auto-dismiss
    pointerInside = false;
    manager.handleAction({ type: "set_expanded", expanded: false });
    expect(manager.isHovering()).toBe(false);

    vi.advanceTimersByTime(20_000);
    expect(manager.getSnapshot().items).toHaveLength(0);
  });

  it("resets hovering on open when pointer is outside the island so remaining completed alerts auto-dismiss", () => {
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
      isPointerInside: () => false,
    });

    manager.push(
      makeAlert({ itemId: "done-1", issueKey: "issue-done-1", kind: "completed", reason: "issue_done" }),
    );
    manager.push(
      makeAlert({ itemId: "attn-1", issueKey: "issue-attn-1", kind: "needs_attention", reason: "question" }),
    );

    manager.handleAction({ type: "set_expanded", expanded: false });
    manager.handleAction({ type: "set_hover", hovering: true });
    manager.handleAction({ type: "open", itemId: "attn-1" });
    expect(manager.isHovering()).toBe(false);
    expect(manager.getSnapshot().items).toHaveLength(1);

    vi.advanceTimersByTime(20_000);
    expect(manager.getSnapshot().items).toHaveLength(0);
  });
});

describe("dynamic island platform mouse pass-through and surface hit testing", () => {
  it("enables forwarded mouse pass-through on macOS and Windows, but keeps Linux interactive", () => {
    expect(supportsMousePassThroughForwarding("darwin")).toBe(true);
    expect(supportsMousePassThroughForwarding("win32")).toBe(true);
    expect(supportsMousePassThroughForwarding("linux")).toBe(false);

    const setIgnoreMouseEvents = vi.fn();
    const fakeWin = {
      isDestroyed: () => false,
      setIgnoreMouseEvents,
    };

    applyDynamicIslandMousePassThrough(fakeWin, true, "win32");
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true });

    applyDynamicIslandMousePassThrough(fakeWin, false, "darwin");
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);

    // Linux must never enable setIgnoreMouseEvents(true) because forward is unsupported
    setIgnoreMouseEvents.mockClear();
    applyDynamicIslandMousePassThrough(fakeWin, true, "linux");
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(false);
  });

  it("supports expanding the idle island and invoking onFocusMain", () => {
    const onFocusMain = vi.fn();
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
      onFocusMain,
    });

    expect(manager.getSnapshot().items).toHaveLength(0);
    expect(manager.getSnapshot().mode).toBe("compact");

    manager.handleAction({ type: "set_expanded", expanded: true });
    expect(manager.getSnapshot().mode).toBe("expanded");

    manager.handleAction({ type: "focus_main" });
    expect(onFocusMain).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().mode).toBe("compact");
  });

  it("tracks live running tasks per window and handles open_task", () => {
    const onOpenTask = vi.fn();
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
      onOpenTask,
    });

    manager.setActiveTasksForWindow(1, [
      {
        taskId: "task-1",
        agentName: "Fullstack",
        title: "Build notch view",
        identifier: "DION-23",
        workspaceSlug: "dione-dhju",
        path: "/dione-dhju/issues/DION-23",
        phase: "running",
      },
      {
        taskId: "task-done",
        agentName: "Fullstack",
        title: "Old finished task",
        workspaceSlug: "dione-dhju",
        path: "/dione-dhju/issues/DION-20",
        phase: "completed",
      },
    ]);

    expect(manager.getSnapshot().activeTasks).toHaveLength(1);
    expect(manager.getSnapshot().activeTasks?.[0]?.taskId).toBe("task-1");

    manager.handleAction({ type: "open_task", taskId: "task-1" });
    expect(onOpenTask).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "task-1" }),
    );

    manager.clearActiveTasksForWindow(1);
    expect(manager.getSnapshot().activeTasks).toHaveLength(0);
  });

  it("tracks workspace issues across statuses, handles open_issue, and clears on session reset", () => {
    const onOpenIssue = vi.fn();
    const isPointerInside = vi.fn(() => false);
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
      onOpenIssue,
      isPointerInside,
    });

    manager.setViewCounts({
      counts: { pending_review: 1, todo: 1 },
      statuses: [
        { key: "pending_review", label: "Pending Review", category: "started" },
        { key: "todo", label: "Todo", category: "unstarted" },
      ],
      issues: [
        {
          issueId: "iss-1",
          identifier: "DION-30",
          title: "Needs review",
          status: "pending_review",
          workspaceSlug: "dione-dhju",
          path: "/dione-dhju/issues/DION-30",
        },
        {
          issueId: "iss-2",
          identifier: "DION-31",
          title: "Backlog item",
          status: "todo",
          workspaceSlug: "dione-dhju",
          path: "/dione-dhju/issues/DION-31",
        },
      ],
    });

    expect(manager.getSnapshot().watchedIssues).toHaveLength(2);

    manager.handleAction({ type: "set_expanded", expanded: true });
    manager.handleAction({ type: "open_issue", issueId: "iss-1" });
    expect(onOpenIssue).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "iss-1", status: "pending_review" }),
    );
    expect(isPointerInside).toHaveBeenCalledWith("compact", true);

    manager.clearForSessionReset();
    expect(manager.getSnapshot().watchedIssues).toEqual([]);
    expect(manager.getSnapshot().viewCounts).toEqual({});
  });

  it("distinguishes cursor inside centered visible notch vs outer transparent padding", () => {
    const bounds = { x: 700, y: 0, width: 520, height: 420 };
    // Idle compact notch is narrow and centered around x = 960, flush at y = 0
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 20 }, bounds, "compact", false),
    ).toBe(true);
    expect(
      isPointInsideDynamicIslandSurface({ x: 800, y: 20 }, bounds, "compact", false),
    ).toBe(false);

    // Active compact notch is wider around x = 960, shallow height
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 20 }, bounds, "compact", true),
    ).toBe(true);
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 80 }, bounds, "compact", true),
    ).toBe(false);

    // Active expanded card covers taller centered area
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 180 }, bounds, "expanded", true),
    ).toBe(true);
    expect(
      isPointInsideDynamicIslandSurface({ x: 706, y: 180 }, bounds, "expanded", true),
    ).toBe(false);
  });
});

describe("dynamic island preferences persistence", () => {
  it("defaults to enabled, loads synchronously, and round-trips saved preferences", async () => {
    const dir = mkdtempSync(join(tmpdir(), "multica-island-prefs-"));
    const filePath = join(dir, "dynamic-island-preferences.json");
    try {
      expect(loadDynamicIslandPreferencesSync(filePath)).toEqual({
        enabled: true,
        watchedViews: ["in_progress", "done"],
        statusAnimations: { in_progress: "fade", in_review: "fade", pending_review: "fade" },
        dismissedIssues: {},
        animation: "fade",
      });
      expect(await loadDynamicIslandPreferences(filePath)).toEqual({
        enabled: true,
        watchedViews: ["in_progress", "done"],
        statusAnimations: { in_progress: "fade", in_review: "fade", pending_review: "fade" },
        dismissedIssues: {},
        animation: "fade",
      });
      await saveDynamicIslandPreferences(filePath, {
        enabled: false,
        watchedViews: ["todo", "pending_review"],
        statusAnimations: { in_progress: "spin", pending_review: "none" },
        dismissedIssues: { "issue-1": "pending_review" },
        animation: "spin",
      });
      expect(loadDynamicIslandPreferencesSync(filePath)).toEqual({
        enabled: false,
        watchedViews: ["todo", "pending_review"],
        statusAnimations: { in_progress: "spin", pending_review: "none" },
        dismissedIssues: { "issue-1": "pending_review" },
        animation: "spin",
      });
      expect(await loadDynamicIslandPreferences(filePath)).toEqual({
        enabled: false,
        watchedViews: ["todo", "pending_review"],
        statusAnimations: { in_progress: "spin", pending_review: "none" },
        dismissedIssues: { "issue-1": "pending_review" },
        animation: "spin",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serializes concurrent toggles without temp-file collisions and keeps disk in sync", async () => {
    const dir = mkdtempSync(join(tmpdir(), "multica-island-concurrent-"));
    const filePath = join(dir, "dynamic-island-preferences.json");
    try {
      const store = new DynamicIslandPreferencesStore(filePath);
      expect(store.getCurrent()).toEqual({
        enabled: true,
        watchedViews: ["in_progress", "done"],
        statusAnimations: { in_progress: "fade", in_review: "fade", pending_review: "fade" },
        dismissedIssues: {},
        animation: "fade",
      });

      const results = await Promise.all([
        store.setEnabled(false),
        store.setEnabled(true),
        store.setEnabled(false),
        store.setEnabled(true),
        store.setEnabled(false),
      ]);

      expect(results[results.length - 1]).toEqual({
        enabled: false,
        watchedViews: ["in_progress", "done"],
        statusAnimations: { in_progress: "fade", in_review: "fade", pending_review: "fade" },
        dismissedIssues: {},
        animation: "fade",
      });
      expect(store.getCurrent()).toEqual({
        enabled: false,
        watchedViews: ["in_progress", "done"],
        statusAnimations: { in_progress: "fade", in_review: "fade", pending_review: "fade" },
        dismissedIssues: {},
        animation: "fade",
      });
      expect(loadDynamicIslandPreferencesSync(filePath)).toEqual({
        enabled: false,
        watchedViews: ["in_progress", "done"],
        statusAnimations: { in_progress: "fade", in_review: "fade", pending_review: "fade" },
        dismissedIssues: {},
        animation: "fade",
      });

      const updated = await store.update({ animation: "none" });
      expect(updated.animation).toBe("none");
      expect(loadDynamicIslandPreferencesSync(filePath).animation).toBe("none");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});


describe("dismissing watched issues", () => {
  it("removes dismissed issues from the status counts and keeps them hidden", () => {
    const persisted: Record<string, string>[] = [];
    const manager = new DynamicIslandStateManager({
      onStateChange: vi.fn(),
      onDismissedIssuesChange: (next) => persisted.push(next),
      onOpenItem: vi.fn(),
    });
    const issue = (id: string, status: string) => ({
      issueId: id,
      identifier: id,
      title: id,
      status,
      workspaceSlug: "ws",
      path: `/ws/issues/${id}`,
    });
    const payload = {
      counts: { pending_review: 2, done: 1 },
      issues: [issue("a", "pending_review"), issue("b", "pending_review"), issue("c", "done")],
    };
    manager.setViewCounts(payload);
    manager.handleAction({ type: "dismiss_issue", issueId: "a" });
    manager.handleAction({ type: "dismiss_issue", issueId: "b" });
    expect(manager.getSnapshot().viewCounts).toEqual({ pending_review: 0, done: 1 });
    expect(persisted.at(-1)).toEqual({ a: "pending_review", b: "pending_review" });
    // Transient empty payload must not wipe persisted dismissals.
    manager.setViewCounts({ counts: {}, issues: [] });
    manager.setViewCounts(payload);
    expect(manager.getSnapshot().watchedIssues?.map((i) => i.issueId)).toEqual(["c"]);
    expect(manager.getSnapshot().viewCounts?.pending_review).toBe(0);

    // Simulates restarting the desktop client with persisted dismissals loaded.
    const restarted = new DynamicIslandStateManager({
      initialDismissedIssues: persisted.at(-1),
      onStateChange: vi.fn(),
      onOpenItem: vi.fn(),
    });
    restarted.setViewCounts(payload);
    expect(restarted.getSnapshot().watchedIssues?.map((i) => i.issueId)).toEqual(["c"]);
    expect(restarted.getSnapshot().viewCounts).toEqual({ pending_review: 0, done: 1 });
  });
});
