// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  computeDynamicIslandBounds,
  parseDynamicIslandAction,
  parseDynamicIslandAlertPayload,
} from "./dynamic-island";

describe("parseDynamicIslandAlertPayload", () => {
  it("accepts a valid needs_attention payload", () => {
    const parsed = parseDynamicIslandAlertPayload({
      slug: "dione-dhju",
      itemId: "item-1",
      issueKey: "issue-1",
      issueIdentifier: "DION-9",
      kind: "needs_attention",
      reason: "question",
      title: "Add desktop dynamic island",
      body: "Need confirmation on placement",
      createdAt: "2026-12-26T03:00:00Z",
    });

    expect(parsed).toEqual({
      slug: "dione-dhju",
      itemId: "item-1",
      issueKey: "issue-1",
      issueIdentifier: "DION-9",
      kind: "needs_attention",
      reason: "question",
      title: "Add desktop dynamic island",
      body: "Need confirmation on placement",
      createdAt: "2026-12-26T03:00:00Z",
    });
  });

  it("truncates oversized title and body rather than dropping urgent alerts", () => {
    const parsed = parseDynamicIslandAlertPayload({
      slug: "dione-dhju",
      itemId: "item-long",
      issueKey: "issue-long",
      issueIdentifier: "DION-".padEnd(80, "1"),
      kind: "needs_attention",
      reason: "task_failed",
      title: "A".repeat(800),
      body: "B".repeat(4_000),
      createdAt: "2026-12-26T03:00:00Z",
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.title.length).toBeLessThanOrEqual(512);
    expect(parsed!.body.length).toBeLessThanOrEqual(2_000);
    expect(parsed!.issueIdentifier!.length).toBeLessThanOrEqual(64);
  });

  it("rejects unknown kinds, unknown reasons, or missing required fields", () => {
    expect(parseDynamicIslandAlertPayload(null)).toBeNull();
    expect(
      parseDynamicIslandAlertPayload({
        slug: "ws",
        itemId: "item-1",
        issueKey: "issue-1",
        kind: "unknown",
        reason: "question",
        title: "Title",
        body: "",
        createdAt: "2026-12-26T03:00:00Z",
      }),
    ).toBeNull();
    expect(
      parseDynamicIslandAlertPayload({
        slug: "ws",
        itemId: "",
        issueKey: "issue-1",
        kind: "completed",
        reason: "issue_done",
        title: "Title",
        body: "",
        createdAt: "2026-12-26T03:00:00Z",
      }),
    ).toBeNull();
  });
});

describe("parseDynamicIslandAction", () => {
  it("validates supported island actions", () => {
    expect(parseDynamicIslandAction({ type: "open", itemId: "item-1" })).toEqual({
      type: "open",
      itemId: "item-1",
    });
    expect(parseDynamicIslandAction({ type: "dismiss", itemId: "item-1" })).toEqual({
      type: "dismiss",
      itemId: "item-1",
    });
    expect(parseDynamicIslandAction({ type: "dismiss_all" })).toEqual({
      type: "dismiss_all",
    });
    expect(parseDynamicIslandAction({ type: "set_expanded", expanded: true })).toEqual({
      type: "set_expanded",
      expanded: true,
    });
    expect(parseDynamicIslandAction({ type: "set_hover", hovering: true })).toEqual({
      type: "set_hover",
      hovering: true,
    });
    expect(parseDynamicIslandAction({ type: "select", index: 2 })).toEqual({
      type: "select",
      index: 2,
    });
    expect(parseDynamicIslandAction({ type: "select", index: -1 })).toBeNull();
    expect(parseDynamicIslandAction({ type: "unknown" })).toBeNull();
  });
});

describe("computeDynamicIslandBounds", () => {
  it("centers compact and expanded bounds near the top of the primary work area", () => {
    const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
    const compact = computeDynamicIslandBounds(workArea, "compact");
    const expanded = computeDynamicIslandBounds(workArea, "expanded");

    expect(compact.x).toBe(Math.round((1920 - compact.width) / 2));
    expect(compact.y).toBe(8);
    expect(expanded.width).toBeGreaterThan(compact.width);
    expect(expanded.height).toBeGreaterThan(compact.height);
    expect(expanded.x).toBe(Math.round((1920 - expanded.width) / 2));
    expect(expanded.y).toBe(8);
  });

  it("clamps width when the work area is narrow", () => {
    const narrow = computeDynamicIslandBounds(
      { x: 100, y: 40, width: 320, height: 600 },
      "expanded",
    );
    expect(narrow.width).toBeLessThanOrEqual(320);
    expect(narrow.x).toBeGreaterThanOrEqual(100);
    expect(narrow.y).toBe(48);
  });
});
