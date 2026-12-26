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
  actorName?: string;
  actorAvatarUrl?: string;
  actorType?: "agent" | "member" | "system";
  kind: DynamicIslandKind;
  reason: DynamicIslandReason;
  title: string;
  body: string;
  createdAt: string;
}

export const DYNAMIC_ISLAND_VIEW_KEYS = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "pending_review",
  "done",
  "cancelled",
] as const;

export type DynamicIslandViewKey = string;

export const DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS: DynamicIslandViewKey[] = [
  "in_progress",
  "done",
];

export const DYNAMIC_ISLAND_ANIMATION_MODES = ["fade", "spin", "none"] as const;

export type DynamicIslandAnimationMode =
  (typeof DYNAMIC_ISLAND_ANIMATION_MODES)[number];

export const DEFAULT_DYNAMIC_ISLAND_ANIMATION: DynamicIslandAnimationMode =
  "fade";

export const DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS: Record<
  string,
  DynamicIslandAnimationMode
> = {
  in_progress: "fade",
  in_review: "fade",
  pending_review: "fade",
};

export function getDefaultDynamicIslandStatusAnimation(
  statusKey: string,
): DynamicIslandAnimationMode {
  return DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS[statusKey] ?? "none";
}

export function resolveDynamicIslandStatusAnimation(
  statusKey: string,
  statusAnimations?: Record<string, DynamicIslandAnimationMode>,
  legacyAnimation?: DynamicIslandAnimationMode,
): DynamicIslandAnimationMode {
  const configured = statusAnimations?.[statusKey];
  if (configured === "fade" || configured === "spin" || configured === "none") {
    return configured;
  }
  if (
    !statusAnimations &&
    legacyAnimation &&
    statusKey in DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS
  ) {
    return legacyAnimation;
  }
  return getDefaultDynamicIslandStatusAnimation(statusKey);
}

export interface DynamicIslandStatusMeta {
  key: string;
  label: string;
  category: "unstarted" | "started" | "done" | "closed";
  color?: string;
  icon?: string;
}

export interface DynamicIslandIssueItem {
  issueId: string;
  identifier?: string;
  title: string;
  status: string;
  workspaceSlug: string;
  path: string;
}

export interface DynamicIslandViewCountsPayload {
  counts: Record<string, number>;
  statuses?: DynamicIslandStatusMeta[];
  issues?: DynamicIslandIssueItem[];
}

export interface DynamicIslandPreferences {
  enabled: boolean;
  watchedViews: DynamicIslandViewKey[];
  statusAnimations: Record<string, DynamicIslandAnimationMode>;
  dismissedIssues?: Record<string, string>;
  animation?: DynamicIslandAnimationMode;
}

export interface DynamicIslandPreferencesUpdate {
  enabled?: boolean;
  watchedViews?: DynamicIslandViewKey[];
  statusAnimations?: Record<string, DynamicIslandAnimationMode>;
  dismissedIssues?: Record<string, string>;
  animation?: DynamicIslandAnimationMode;
}

interface DynamicIslandDesktopBridge {
  showDynamicIslandAlert?: (payload: DynamicIslandAlertPayload) => void;
  dynamicIsland?: {
    getPreferences: () => Promise<DynamicIslandPreferences>;
    setEnabled: (enabled: boolean) => Promise<DynamicIslandPreferences>;
    setPreferences?: (
      update: DynamicIslandPreferencesUpdate,
    ) => Promise<DynamicIslandPreferences>;
    reportViewCounts?: (
      payload: Record<string, number> | DynamicIslandViewCountsPayload,
    ) => void;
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
export interface DynamicIslandActorInfo {
  name?: string;
  avatarUrl?: string | null;
  type?: "agent" | "member" | "system";
}

export function classifyDynamicIslandInboxItem(
  item: InboxItem,
  slug: string,
  actor?: DynamicIslandActorInfo,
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
  const actorName = actor?.name?.trim()
    ? truncateDynamicIslandText(actor.name.trim(), 64)
    : undefined;
  const actorAvatarUrl = actor?.avatarUrl?.trim() || undefined;
  const actorType = actor?.type ?? (item.actor_type ?? undefined);

  return {
    slug,
    itemId: item.id,
    issueKey: item.issue_id ?? item.id,
    ...(issueIdentifier ? { issueIdentifier } : {}),
    ...(actorName ? { actorName } : {}),
    ...(actorAvatarUrl ? { actorAvatarUrl } : {}),
    ...(actorType ? { actorType } : {}),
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
  actor?: DynamicIslandActorInfo,
): boolean {
  const bridge = getDynamicIslandBridge();
  if (!bridge?.showDynamicIslandAlert) return false;
  const payload = classifyDynamicIslandInboxItem(item, slug, actor);
  if (!payload) return false;
  bridge.showDynamicIslandAlert(payload);
  return true;
}

export function isDynamicIslandSupported(): boolean {
  return Boolean(getDynamicIslandBridge()?.dynamicIsland);
}

function normalizeAnimationMode(value: unknown): DynamicIslandAnimationMode {
  return value === "fade" || value === "spin" || value === "none"
    ? value
    : DEFAULT_DYNAMIC_ISLAND_ANIMATION;
}

function normalizeStatusAnimations(
  value: unknown,
  legacyAnimation?: unknown,
): Record<string, DynamicIslandAnimationMode> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const out: Record<string, DynamicIslandAnimationMode> = {};
    for (const [key, mode] of Object.entries(value as Record<string, unknown>)) {
      if (mode === "fade" || mode === "spin" || mode === "none") {
        out[key] = mode;
      }
    }
    return out;
  }
  const fallback = normalizeAnimationMode(legacyAnimation);
  return {
    in_progress: fallback,
    in_review: fallback,
    pending_review: fallback,
  };
}

export async function getDynamicIslandPreferences(): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) {
    return {
      enabled: false,
      watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
      statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
      animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
    };
  }
  const prefs = await api.getPreferences();
  return {
    enabled: Boolean(prefs.enabled),
    watchedViews: Array.isArray(prefs.watchedViews)
      ? prefs.watchedViews
      : [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
    statusAnimations: normalizeStatusAnimations(
      prefs.statusAnimations,
      prefs.animation,
    ),
    animation: normalizeAnimationMode(prefs.animation),
  };
}

export async function setDynamicIslandEnabled(
  enabled: boolean,
): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) {
    return {
      enabled: false,
      watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
      statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
      animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
    };
  }
  if (api.setPreferences) {
    return api.setPreferences({ enabled });
  }
  return api.setEnabled(enabled);
}

export async function setDynamicIslandWatchedViews(
  watchedViews: DynamicIslandViewKey[],
): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) {
    return {
      enabled: false,
      watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
      statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
      animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
    };
  }
  if (api.setPreferences) {
    return api.setPreferences({ watchedViews });
  }
  return api.getPreferences();
}

export async function setDynamicIslandStatusAnimations(
  statusAnimations: Record<string, DynamicIslandAnimationMode>,
): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) {
    return {
      enabled: false,
      watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
      statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
      animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
    };
  }
  if (api.setPreferences) {
    return api.setPreferences({ statusAnimations });
  }
  return api.getPreferences();
}

export async function setDynamicIslandAnimation(
  animation: DynamicIslandAnimationMode,
): Promise<DynamicIslandPreferences> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) {
    return {
      enabled: false,
      watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
      statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
      animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
    };
  }
  if (api.setPreferences) {
    return api.setPreferences({ animation });
  }
  return api.getPreferences();
}

export function reportDynamicIslandViewCounts(
  payload: Record<string, number> | DynamicIslandViewCountsPayload,
): void {
  getDynamicIslandBridge()?.dynamicIsland?.reportViewCounts?.(payload);
}

export async function previewDynamicIslandAlert(
  kind: DynamicIslandKind,
): Promise<void> {
  const api = getDynamicIslandBridge()?.dynamicIsland;
  if (!api) return;
  await api.preview(kind);
}
