import type { InboxItem } from "../types";

export interface InboxTreeMeta {
  /** 0 = root or standalone, 1 = child of a parent present in the list, 2+ = deeper descendant. */
  depth: number;
  /** True when the linked issue's parent issue is present in the list above this row. */
  hasParentInList: boolean;
  /** True when at least one child issue follows under this row in the list. */
  hasChildrenInList: boolean;
  /** True when this row is the last visible child of its parent in the list. */
  isLastChild: boolean;
  /** For each ancestor depth (0 .. depth - 2), whether that ancestor still has siblings below. */
  ancestorHasNextSibling: boolean[];
}

const ROOT_META: InboxTreeMeta = {
  depth: 0,
  hasParentInList: false,
  hasChildrenInList: false,
  isLastChild: false,
  ancestorHasNextSibling: [],
};

/**
 * Reorders an inbox list (already deduplicated and sorted newest-first) into
 * a parent-first tree:
 * - Parent issues appear before their child issues.
 * - Children of a parent are grouped directly beneath that parent, ordered by
 *   their subtree's newest notification.
 * - Root groups (parents with children, standalone issues, orphan children
 *   whose parent is not in the list, and issue-less notifications) are ordered
 *   by the newest notification anywhere in that group so a fresh child update
 *   still surfaces the parent+child group near the top.
 */
export function orderInboxItemsAsTree(items: readonly InboxItem[]): InboxItem[] {
  if (items.length <= 1) return [...items];

  const issueIdToIndex = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const issueId = items[i]!.issue_id;
    if (issueId && !issueIdToIndex.has(issueId)) {
      issueIdToIndex.set(issueId, i);
    }
  }

  const parentIndexOf = new Array<number>(items.length).fill(-1);
  const childrenOf = new Map<number, number[]>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const parentIssueId = item.issue_parent_id;
    if (!parentIssueId || parentIssueId === item.issue_id) continue;
    const parentIdx = issueIdToIndex.get(parentIssueId);
    if (parentIdx === undefined || parentIdx === i) continue;
    parentIndexOf[i] = parentIdx;
    const list = childrenOf.get(parentIdx);
    if (list) list.push(i);
    else childrenOf.set(parentIdx, [i]);
  }

  // Fast path: no parent-child pairs in this list.
  if (childrenOf.size === 0) return [...items];

  // Break any cycle defensively so DFS always terminates and every node is emitted.
  const visitState = new Uint8Array(items.length); // 0 = unvisited, 1 = visiting, 2 = visited
  const breakCycle = (idx: number) => {
    if (visitState[idx] !== 0) return;
    visitState[idx] = 1;
    const parentIdx = parentIndexOf[idx]!;
    if (parentIdx !== -1) {
      if (visitState[parentIdx] === 1) {
        // Detach this node from its parent to break the cycle.
        const siblings = childrenOf.get(parentIdx);
        if (siblings) {
          const pos = siblings.indexOf(idx);
          if (pos !== -1) siblings.splice(pos, 1);
          if (siblings.length === 0) childrenOf.delete(parentIdx);
        }
        parentIndexOf[idx] = -1;
      } else {
        breakCycle(parentIdx);
      }
    }
    visitState[idx] = 2;
  };
  for (let i = 0; i < items.length; i++) breakCycle(i);

  const subtreeMinIndex = new Array<number>(items.length);
  const computeMinIndex = (idx: number): number => {
    if (subtreeMinIndex[idx] !== undefined) return subtreeMinIndex[idx]!;
    let min = idx;
    const children = childrenOf.get(idx);
    if (children) {
      for (const childIdx of children) {
        const childMin = computeMinIndex(childIdx);
        if (childMin < min) min = childMin;
      }
    }
    subtreeMinIndex[idx] = min;
    return min;
  };
  for (let i = 0; i < items.length; i++) computeMinIndex(i);

  const roots: number[] = [];
  for (let i = 0; i < items.length; i++) {
    if (parentIndexOf[i] === -1) roots.push(i);
    const children = childrenOf.get(i);
    if (children && children.length > 1) {
      children.sort((a, b) => subtreeMinIndex[a]! - subtreeMinIndex[b]! || a - b);
    }
  }
  roots.sort((a, b) => subtreeMinIndex[a]! - subtreeMinIndex[b]! || a - b);

  const result: InboxItem[] = [];
  const appendTree = (idx: number) => {
    result.push(items[idx]!);
    const children = childrenOf.get(idx);
    if (!children) return;
    for (const childIdx of children) appendTree(childIdx);
  };
  for (const rootIdx of roots) appendTree(rootIdx);

  return result;
}

/**
 * Computes tree-rendering metadata for a visible/rendered inbox list.
 * Runs against the final slice (after any truncation/limit) so connector lines
 * never dangle when a parent or sibling is outside the visible slice.
 */
export function getInboxTreeMeta(items: readonly InboxItem[]): InboxTreeMeta[] {
  if (items.length === 0) return [];

  const issueIndex = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const issueId = items[i]!.issue_id;
    if (issueId && !issueIndex.has(issueId)) {
      issueIndex.set(issueId, i);
    }
  }

  // Count how many visible children immediately follow each parent in list order.
  const childCountByParentIdx = new Map<number, number>();
  const parentIdxOfRow = new Array<number>(items.length).fill(-1);
  for (let i = 0; i < items.length; i++) {
    const parentId = items[i]!.issue_parent_id;
    if (!parentId || parentId === items[i]!.issue_id) continue;
    const pIdx = issueIndex.get(parentId);
    // Only treat as a tree child if its parent appeared earlier in the list.
    if (pIdx !== undefined && pIdx < i) {
      parentIdxOfRow[i] = pIdx;
      childCountByParentIdx.set(pIdx, (childCountByParentIdx.get(pIdx) ?? 0) + 1);
    }
  }

  if (childCountByParentIdx.size === 0) {
    return items.map(() => ROOT_META);
  }

  const stack: { rowIdx: number; remainingChildren: number }[] = [];
  const metas: InboxTreeMeta[] = new Array(items.length);

  for (let i = 0; i < items.length; i++) {
    const pIdx = parentIdxOfRow[i]!;
    if (pIdx === -1) {
      stack.length = 0;
    } else {
      while (stack.length > 0 && stack[stack.length - 1]!.rowIdx !== pIdx) {
        stack.pop();
      }
    }

    const depth = stack.length;
    let isLastChild = false;
    const ancestorHasNextSibling: boolean[] = [];

    if (depth > 0) {
      for (let k = 0; k < depth - 1; k++) {
        ancestorHasNextSibling.push(stack[k]!.remainingChildren > 0);
      }
      const parentEntry = stack[depth - 1]!;
      parentEntry.remainingChildren -= 1;
      isLastChild = parentEntry.remainingChildren === 0;
    }

    const ownChildCount = childCountByParentIdx.get(i) ?? 0;
    metas[i] = {
      depth,
      hasParentInList: depth > 0,
      hasChildrenInList: ownChildCount > 0,
      isLastChild,
      ancestorHasNextSibling,
    };

    if (ownChildCount > 0) {
      stack.push({ rowIdx: i, remainingChildren: ownChildCount });
    }
  }

  return metas;
}
