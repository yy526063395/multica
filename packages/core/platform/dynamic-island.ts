"use client";

import type { InboxItem } from "../types";

export type DynamicIslandKind = "needs_attention" | "completed";

export const DYNAMIC_ISLAND_MAX_TITLE_LENGTH = 512;
export const DYNAMIC_ISLAND_MAX_BODY_LENGTH = 2_000;
export const DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH = 64;

/**
 * Truncates text to fit within `maxLength` UTF-16 code units without splitting
 * a surrogate pair, appending an ellipsis when trimmed.
 */
export function truncateDynamicIslandText(
  value: string,
  maxLength: number,
): string {
  if (value.length <= maxLength) return value;
  if (maxLength <= 1) return value.slice(0, Math.max(0, maxLength));
  let cut = maxLength - 1;
  const code = value.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    cut -= 1;
  }
  return `${value.slice(0, cut)}…`;
}

export type DynamicIslandReason =
  | "question"
  | "blocked"
  | "task_failed"
  | "review_requested"
  | "pending_review"
  | "app_action"
  | "mentioned"
  | "assigned"
  | "action_required"
  | "issue_done"
  | "ready_for_review"
  | "task_completed"
  | "children_done"
  | "blockers_done"
  | "quick_create_done";

export interface DynamicIslandAlertPayload {
  slug: string;
  itemId: string;
  issueKey: string;
  issueIdentifier?: string;
  kind: DynamicIslandKind;
  reason: DynamicIslandReason;
  title: string;
  body: string;
  createdAt: string;
}

export interface DynamicIslandPreferences {
  enabled: boolean;
}

interface DynamicIslandDesktopBridge {
  showDynamicIslandAlert?: (payload: DynamicIslandAlertPayload) => void;
  dynamicIsland?: {
    getPreferences: () => Promise<DynamicIslandPreferences>;
    setEnabled: (enabled: boolean) => Promise<DynamicIslandPreferences>;
    preview: (kind: DynamicIslandKind) => Promise<void>;
  };
}

function getDynamicIslandBridge(): DynamicIslandDesktopBridge | undefined {
  return (
    globalThis as unknown as {
      desktopAPI?: DynamicIslandDesktopBridge;
    }
  ).desktopAPI;
}

function resolveClassification(
  item: InboxItem,
): { kind: DynamicIslandKind; reason: DynamicIslandReason } | null {
  switch (item.type) {
    case "agent_question":
      return { kind: "needs_attention", reason: "question" };
    case "agent_blocked":
      return { kind: "needs_attention", reason: "blocked" };
    case "task_failed":
      return { kind: "needs_attention", reason: "task_failed" };
    case "review_requested":
      return { kind: "needs_attention", reason: "review_requested" };
    case "app_action_requested":
    case "app_action_reminder":
    case "app_connect_requested":
      return { kind: "needs_attention", reason: "app_action" };
    case "mentioned":
    case "doc_mentioned":
      return { kind: "needs_attention", reason: "mentioned" };
    case "issue_assigned":
      return item.severity === "action_required"
        ? { kind: "needs_attention", reason: "assigned" }
        : null;
    case "agent_completed":
    case "task_completed":
      return { kind: "completed", reason: "task_completed" };
    case "children_done":
      return { kind: "completed", reason: "children_done" };
    case "blockers_done":
      return { kind: "completed", reason: "blockers_done" };
    case "quick_create_done":
      return { kind: "completed", reason: "quick_create_done" };
    case "status_changed": {
      const targetStatus = item.details?.to ?? item.issue_status ?? "";
      if (targetStatus === "blocked") {
        return { kind: "needs_attention", reason: "blocked" };
      }
      if (targetStatus === "pending_review") {
        return { kind: "needs_attention", reason: "pending_review" };
      }
      if (targetStatus === "done") {
        return { kind: "completed", reason: "issue_done" };
      }
      if (targetStatus === "in_review") {
        return { kind: "completed", reason: "ready_for_review" };
      }
      return null;
    }
    default:
      return item.severity === "action_required"
        ? { kind: "needs_attention", reason: "action_required" }
        : null;
  }
}

/**
 * Classifies an incoming inbox event into a Desktop Dynamic Island reminder
 * when human intervention is needed or a requirement/task has completed.
 * Routine updates return null so the island stays quiet unless action or
 * completion genuinely occurred.
 */
export function classifyDynamicIslandInboxItem(
  item: InboxItem,
  slug: string,
): DynamicIslandAlertPayload | null {
  const classification = resolveClassification(item);
  if (!classification) return null;

  const rawTitle = (item.issue_title ?? item.title).trim() || item.title;
  const title = truncateDynamicIslandText(
    rawTitle,
    DYNAMIC_ISLAND_MAX_TITLE_LENGTH,
  );
  const body = truncateDynamicIslandText(
    item.body ?? "",
    DYNAMIC_ISLAND_MAX_BODY_LENGTH,
  );
  const rawIdentifier = item.issue_identifier?.trim();
  const issueIdentifier = rawIdentifier
    ? truncateDynamicIslandText(rawIdentifier, DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH)
    : undefined;

  return {
    slug,
    itemId: item.id,
    issueKey: item.issue_id ?? item.id,
    ...(issueIdentifier ? { issueIdentifier } : {}),
    kind: classification.kind,
    reason: classification.reason,
    title,
    body,
    createdAt: item.created_at,
  };
}

/**
 * Emits a Dynamic Island reminder to Electron main when running on Desktop and
 * the inbox event qualifies. Returns true when handed off to Desktop main.
 */
export function notifyDynamicIslandFromInbox(
  item: InboxItem,
  slug: string,
): boolean {
  const bridge = getDynamicIslandBridge();
  if (!bridge?.showDynamicIslandAlert) return false;
  const payload = classifyDynamicIslandInboxItem(item, slug);
  if (!payload) return false;
  bridge.showDynamicIslandAlert(payload);
  return true;
}

export function isDynamicIslandSupported(): boolean {
  return Boolean(getDynamicIslandBridge()?.dynamicIsland);
}

export async function getDynamicIslandPreferences(): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) return { enabled: false };
  return api.getPreferences();
}

export async function setDynamicIslandEnabled(
  enabled: boolean,
): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) return { enabled: false };
  return api.setEnabled(enabled);
}

export async function previewDynamicIslandAlert(
  kind: DynamicIslandKind,
): Promise<void> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) return;
  await api.preview(kind);
}
