"use client";

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { IssueView } from "../api/schemas";
import { pinListOptions } from "../pins/queries";
import { reorderVisibleIds } from "../navigation/reorder-visible-ids";
import type { PinnedItem } from "../types";
import { issueViewEverywhereOptions } from "./queries";
import { issueViewPreferenceOptions, useUpdateIssueViewPreference } from "./preferences";

/** The views every workspace has without saving anything. */
export type BuiltinViewKey =
  | "all_issues"
  | "my_work"
  | "working"
  | "pending_review"
  | "in_review"
  | "subscribed";
export const BUILTIN_VIEW_KEYS: readonly BuiltinViewKey[] = [
  "all_issues",
  "my_work",
  "working",
  "pending_review",
  "in_review",
  "subscribed",
];

export const builtinViewItemId = (key: BuiltinViewKey) => `builtin:${key}`;
export const savedViewItemId = (viewId: string) => `view:${viewId}`;

/** Built-ins an order saved before My work replaced My issues and My agents can hold. */
const LEGACY_MY_WORK_IDS = new Set(["builtin:my_issues", "builtin:my_agents"]);
const LEGACY_UNREAD_ID = "builtin:unread";

/**
 * A saved order in today's built-ins: My issues and My agents become My work,
 * followed by Working and Subscribed, which did not exist then; Unread goes.
 */
export function migrateSidebarViewOrder(
  order: readonly string[],
  hidden: readonly string[] = [],
): string[] {
  let next = [...order];
  if (next.some((id) => LEGACY_MY_WORK_IDS.has(id) || id === LEGACY_UNREAD_ID)) {
    const added = [builtinViewItemId("working"), builtinViewItemId("subscribed")].filter((id) => !next.includes(id));
    const migrated: string[] = [];
    for (const id of next) {
      if (id === LEGACY_UNREAD_ID) continue;
      if (!LEGACY_MY_WORK_IDS.has(id)) {
        migrated.push(id);
        continue;
      }
      const myWork = builtinViewItemId("my_work");
      if (migrated.includes(myWork)) continue;
      migrated.push(myWork, ...added);
    }
    next = [...new Set(migrated)];
  }
  const pendingReview = builtinViewItemId("pending_review");
  const inReview = builtinViewItemId("in_review");
  if (!next.includes(pendingReview) && !hidden.includes(pendingReview)) {
    const inReviewIndex = next.indexOf(inReview);
    if (inReviewIndex !== -1) {
      next.splice(inReviewIndex, 0, pendingReview);
    }
  }
  return next;
}

export const SIDEBAR_VIEWS_SCOPE = { scope_type: "sidebar" } as const;

export type SidebarViewItem =
  | { id: string; kind: "builtin"; key: BuiltinViewKey }
  | { id: string; kind: "view"; view: IssueView };

const EMPTY_VIEWS: IssueView[] = [];
const EMPTY_PINS: PinnedItem[] = [];
const EMPTY_HIDDEN: string[] = [];

/**
 * The starred list before the user has arranged it: the default built-ins,
 * the user's own views, then views they had pinned under the old Pinned
 * section.
 */
export function defaultSidebarViewOrder(
  views: readonly IssueView[],
  userId: string | undefined,
  pinnedViewIds: readonly string[],
): string[] {
  const ids = BUILTIN_VIEW_KEYS.map(builtinViewItemId);
  for (const view of views) {
    if (view.owner_id === userId) ids.push(savedViewItemId(view.id));
  }
  for (const viewId of pinnedViewIds) {
    const id = savedViewItemId(viewId);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Resolve starred ids to items, dropping views that were deleted or unshared. */
export function resolveSidebarViewItems(
  order: readonly string[],
  views: readonly IssueView[],
): SidebarViewItem[] {
  const byId = new Map(views.map((view) => [savedViewItemId(view.id), view]));
  const builtins = new Map(BUILTIN_VIEW_KEYS.map((key) => [builtinViewItemId(key), key]));
  const items: SidebarViewItem[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    if (seen.has(id)) continue;
    seen.add(id);
    const key = builtins.get(id);
    if (key) {
      items.push({ id, kind: "builtin", key });
      continue;
    }
    const view = byId.get(id);
    if (view) items.push({ id, kind: "view", view });
  }
  return items;
}

/**
 * The user's starred views in sidebar order, with the writes that rearrange
 * them. Until the first write the list is derived, so views the user creates
 * elsewhere still show up.
 */
export function useSidebarViews(wsId: string, userId: string | undefined) {
  const viewsQuery = useQuery(issueViewEverywhereOptions(wsId));
  const views = viewsQuery.data ?? EMPTY_VIEWS;
  const preferenceQuery = useQuery(issueViewPreferenceOptions(wsId, SIDEBAR_VIEWS_SCOPE));
  const pinsQuery = useQuery({
    ...pinListOptions(wsId, userId ?? ""),
    enabled: !!wsId && !!userId,
  });
  const pins = pinsQuery.data ?? EMPTY_PINS;
  const save = useUpdateIssueViewPreference(wsId, SIDEBAR_VIEWS_SCOPE);

  const preference = preferenceQuery.data;
  const storedOrder = preference && preference.updated_at !== "" ? preference.prefs.order : null;
  const storedHidden =
    preference && preference.updated_at !== "" ? (preference.prefs.hidden ?? EMPTY_HIDDEN) : EMPTY_HIDDEN;
  const savedOrder = useMemo(
    () => (storedOrder ? migrateSidebarViewOrder(storedOrder, storedHidden) : null),
    [storedOrder, storedHidden],
  );
  const order = useMemo(
    () =>
      savedOrder ??
      defaultSidebarViewOrder(
        views,
        userId,
        pins.filter((pin) => pin.item_type === "view").map((pin) => pin.item_id),
      ),
    [savedOrder, views, userId, pins],
  );
  const items = useMemo(() => resolveSidebarViewItems(order, views), [order, views]);

  // A write replaces the whole stored order, so it waits until that order is
  // known: the saved one, or the default derived from views and pins.
  const ready =
    preferenceQuery.isSuccess &&
    (savedOrder !== null || (viewsQuery.isSuccess && (!userId || pinsQuery.isSuccess)));
  const write = useCallback(
    async (next: string[]) => {
      if (ready) await save({ hidden: [], order: next });
    },
    [ready, save, storedHidden],
  );

  return {
    items,
    /** Saved views are still loading; built-ins render regardless. */
    viewsPending: viewsQuery.isPending,
    orderLoading: preferenceQuery.isLoading || viewsQuery.isLoading || pinsQuery.isLoading,
    isStarred: useCallback((id: string) => order.includes(id), [order]),
    star: useCallback((id: string) => {
      if (!order.includes(id)) void write([...order, id]);
    }, [order, write]),
    unstar: useCallback((id: string) => {
      void write(order.filter((other) => other !== id));
    }, [order, write]),
    /** Takes the visible items' ids in their new order. Resolves once the write has settled. */
    reorder: useCallback((visibleIds: string[]) => write(reorderVisibleIds(order, visibleIds)), [order, write]),
  };
}
