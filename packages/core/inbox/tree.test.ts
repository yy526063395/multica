// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { InboxItem } from "../types";
import { getInboxTreeMeta, orderInboxItemsAsTree } from "./tree";

function makeItem(
  id: string,
  overrides: Partial<InboxItem> = {},
): InboxItem {
  return {
    id,
    workspace_id: "ws-1",
    recipient_type: "member",
    recipient_id: "user-1",
    actor_type: "member",
    actor_id: "user-2",
    type: "new_comment",
    severity: "info",
    issue_id: `issue-${id}`,
    issue_parent_id: null,
    title: `Title ${id}`,
    body: null,
    issue_status: "todo",
    read: false,
    archived: false,
    created_at: "2026-01-01T00:00:00Z",
    details: null,
    ...overrides,
  };
}

describe("orderInboxItemsAsTree", () => {
  it("keeps standalone items and issue-less items in their original order", () => {
    const items = [
      makeItem("a"),
      makeItem("sys", { issue_id: null }),
      makeItem("b"),
    ];
    expect(orderInboxItemsAsTree(items).map((i) => i.id)).toEqual(["a", "sys", "b"]);
  });

  it("places parent before its children even when child notification is newer", () => {
    // Input is newest-first: child-1 is newest, then standalone, then parent.
    const items = [
      makeItem("child-1", { issue_id: "iss-c1", issue_parent_id: "iss-p" }),
      makeItem("other", { issue_id: "iss-o" }),
      makeItem("parent", { issue_id: "iss-p", issue_parent_id: null }),
      makeItem("child-2", { issue_id: "iss-c2", issue_parent_id: "iss-p" }),
    ];
    expect(orderInboxItemsAsTree(items).map((i) => i.id)).toEqual([
      "parent",
      "child-1",
      "child-2",
      "other",
    ]);
  });

  it("keeps orphan child (parent not in list) in its normal position as root", () => {
    const items = [
      makeItem("a"),
      makeItem("orphan", { issue_id: "iss-orphan", issue_parent_id: "missing-parent" }),
      makeItem("b"),
    ];
    const ordered = orderInboxItemsAsTree(items);
    expect(ordered.map((i) => i.id)).toEqual(["a", "orphan", "b"]);
    const meta = getInboxTreeMeta(ordered);
    expect(meta.every((m) => m.depth === 0 && !m.hasParentInList)).toBe(true);
  });

  it("supports multi-level nesting (grandparent -> parent -> child)", () => {
    const items = [
      makeItem("grandchild", { issue_id: "iss-gc", issue_parent_id: "iss-c" }),
      makeItem("grandparent", { issue_id: "iss-gp", issue_parent_id: null }),
      makeItem("child", { issue_id: "iss-c", issue_parent_id: "iss-gp" }),
    ];
    const ordered = orderInboxItemsAsTree(items);
    expect(ordered.map((i) => i.id)).toEqual(["grandparent", "child", "grandchild"]);
    const meta = getInboxTreeMeta(ordered);
    expect(meta[0]).toMatchObject({ depth: 0, hasParentInList: false, hasChildrenInList: true });
    expect(meta[1]).toMatchObject({ depth: 1, hasParentInList: true, hasChildrenInList: true, isLastChild: true });
    expect(meta[2]).toMatchObject({
      depth: 2,
      hasParentInList: true,
      hasChildrenInList: false,
      isLastChild: true,
      ancestorHasNextSibling: [false],
    });
  });

  it("handles cycles defensively without infinite recursion", () => {
    const items = [
      makeItem("a", { issue_id: "iss-a", issue_parent_id: "iss-b" }),
      makeItem("b", { issue_id: "iss-b", issue_parent_id: "iss-a" }),
    ];
    const ordered = orderInboxItemsAsTree(items);
    expect(ordered).toHaveLength(2);
  });
});

describe("getInboxTreeMeta", () => {
  it("marks isLastChild accurately for multiple children under one parent", () => {
    const items = orderInboxItemsAsTree([
      makeItem("p", { issue_id: "iss-p" }),
      makeItem("c1", { issue_id: "iss-c1", issue_parent_id: "iss-p" }),
      makeItem("c2", { issue_id: "iss-c2", issue_parent_id: "iss-p" }),
      makeItem("standalone", { issue_id: "iss-s" }),
    ]);
    const meta = getInboxTreeMeta(items);
    expect(meta.map((m) => [m.depth, m.hasChildrenInList, m.isLastChild])).toEqual([
      [0, true, false],
      [1, false, false],
      [1, false, true],
      [0, false, false],
    ]);
  });

  it("treats a child whose parent was truncated out of the slice as depth 0", () => {
    const items = [
      makeItem("standalone", { issue_id: "iss-s" }),
      makeItem("c1", { issue_id: "iss-c1", issue_parent_id: "iss-p-missing" }),
    ];
    const meta = getInboxTreeMeta(items);
    expect(meta[1]).toMatchObject({ depth: 0, hasParentInList: false, isLastChild: false });
  });
});
