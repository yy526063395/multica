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

  it("shows expanded on arrival, deduplicates by itemId, and contracts after delay", () => {
    const states: Array<{ count: number; mode: string }> = [];
    const manager = new DynamicIslandStateManager({
      onStateChange: (snapshot) => {
        states.push({ count: snapshot.items.length, mode: snapshot.mode });
      },
      onOpenItem: vi.fn(),
    });

    expect(manager.push(makeAlert())).toBe(true);
    expect(manager.push(makeAlert())).toBe(false); // duplicate itemId
    expect(manager.getSnapshot().mode).toBe("expanded");
    expect(manager.getSnapshot().items).toHaveLength(1);
    expect(manager.wasItemPresented("item-1")).toBe(true);

    vi.advanceTimersByTime(6_000);
    expect(manager.getSnapshot().mode).toBe("compact");
    // needs_attention remains visible in compact pill until acted on or dismissed
    vi.advanceTimersByTime(30_000);
    expect(manager.getSnapshot().items).toHaveLength(1);
    expect(states[0]).toEqual({ count: 1, mode: "expanded" });
  });

  it("auto-dismisses completed items after compact timeout unless hovered", () => {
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
    expect(manager.getSnapshot().mode).toBe("expanded");

    // Hovering pauses auto-contraction
    manager.handleAction({ type: "set_hover", hovering: true });
    vi.advanceTimersByTime(10_000);
    expect(manager.getSnapshot().mode).toBe("expanded");

    // Unhover resumes contraction -> compact -> auto-dismiss
    manager.handleAction({ type: "set_hover", hovering: false });
    vi.advanceTimersByTime(6_000);
    expect(manager.getSnapshot().mode).toBe("compact");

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

  it("distinguishes cursor inside visible capsule vs outer transparent padding", () => {
    const compactBounds = { x: 800, y: 8, width: 324, height: 68 };
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 28 }, compactBounds, "compact"),
    ).toBe(true);
    // Outer top/bottom transparent padding around compact pill
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 9 }, compactBounds, "compact"),
    ).toBe(false);
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 72 }, compactBounds, "compact"),
    ).toBe(false);

    const expandedBounds = { x: 746, y: 8, width: 428, height: 184 };
    expect(
      isPointInsideDynamicIslandSurface({ x: 960, y: 120 }, expandedBounds, "expanded"),
    ).toBe(true);
    expect(
      isPointInsideDynamicIslandSurface({ x: 748, y: 120 }, expandedBounds, "expanded"),
    ).toBe(false);
  });
});

describe("dynamic island preferences persistence", () => {
  it("defaults to enabled, loads synchronously, and round-trips saved preferences", async () => {
    const dir = mkdtempSync(join(tmpdir(), "multica-island-prefs-"));
    const filePath = join(dir, "dynamic-island-preferences.json");
    try {
      expect(loadDynamicIslandPreferencesSync(filePath)).toEqual({ enabled: true });
      expect(await loadDynamicIslandPreferences(filePath)).toEqual({ enabled: true });
      await saveDynamicIslandPreferences(filePath, { enabled: false });
      expect(loadDynamicIslandPreferencesSync(filePath)).toEqual({ enabled: false });
      expect(await loadDynamicIslandPreferences(filePath)).toEqual({ enabled: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serializes concurrent toggles without temp-file collisions and keeps disk in sync", async () => {
    const dir = mkdtempSync(join(tmpdir(), "multica-island-concurrent-"));
    const filePath = join(dir, "dynamic-island-preferences.json");
    try {
      const store = new DynamicIslandPreferencesStore(filePath);
      expect(store.getCurrent()).toEqual({ enabled: true });

      const results = await Promise.all([
        store.setEnabled(false),
        store.setEnabled(true),
        store.setEnabled(false),
        store.setEnabled(true),
        store.setEnabled(false),
      ]);

      expect(results[results.length - 1]).toEqual({ enabled: false });
      expect(store.getCurrent()).toEqual({ enabled: false });
      expect(loadDynamicIslandPreferencesSync(filePath)).toEqual({ enabled: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
