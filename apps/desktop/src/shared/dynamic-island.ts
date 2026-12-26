import {
  DEFAULT_DYNAMIC_ISLAND_ANIMATION,
  DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
  DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  DYNAMIC_ISLAND_ANIMATION_MODES,
  DYNAMIC_ISLAND_MAX_BODY_LENGTH,
  DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH,
  DYNAMIC_ISLAND_MAX_TITLE_LENGTH,
  DYNAMIC_ISLAND_VIEW_KEYS,
  getDefaultDynamicIslandStatusAnimation,
  resolveDynamicIslandStatusAnimation,
  truncateDynamicIslandText,
  type DynamicIslandAlertPayload,
  type DynamicIslandAnimationMode,
  type DynamicIslandIssueItem,
  type DynamicIslandKind,
  type DynamicIslandPreferences,
  type DynamicIslandPreferencesUpdate,
  type DynamicIslandReason,
  type DynamicIslandStatusMeta,
  type DynamicIslandViewCountsPayload,
  type DynamicIslandViewKey,
} from "@multica/core/platform";

export {
  DEFAULT_DYNAMIC_ISLAND_ANIMATION,
  DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
  DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  DYNAMIC_ISLAND_ANIMATION_MODES,
  DYNAMIC_ISLAND_VIEW_KEYS,
  getDefaultDynamicIslandStatusAnimation,
  resolveDynamicIslandStatusAnimation,
};

export type {
  DynamicIslandAlertPayload,
  DynamicIslandAnimationMode,
  DynamicIslandIssueItem,
  DynamicIslandKind,
  DynamicIslandPreferences,
  DynamicIslandPreferencesUpdate,
  DynamicIslandReason,
  DynamicIslandStatusMeta,
  DynamicIslandViewCountsPayload,
  DynamicIslandViewKey,
};

export const DYNAMIC_ISLAND_WINDOW_ARGUMENT = "--multica-island-window";
export const DYNAMIC_ISLAND_PUSH_CHANNEL = "dynamic-island:push";
export const DYNAMIC_ISLAND_STATE_CHANNEL = "dynamic-island:state";
export const DYNAMIC_ISLAND_GET_STATE_CHANNEL = "dynamic-island:get-state";
export const DYNAMIC_ISLAND_ACTION_CHANNEL = "dynamic-island:action";
export const DYNAMIC_ISLAND_PREFS_GET_CHANNEL = "dynamic-island:prefs-get";
export const DYNAMIC_ISLAND_PREFS_SET_CHANNEL = "dynamic-island:prefs-set";
export const DYNAMIC_ISLAND_PREVIEW_CHANNEL = "dynamic-island:preview";
export const DYNAMIC_ISLAND_VIEW_COUNTS_CHANNEL = "dynamic-island:view-counts";

export type DynamicIslandMode = "compact" | "expanded";

export interface DynamicIslandTaskItem {
  taskId: string;
  agentName: string;
  agentAvatarUrl?: string;
  title: string;
  identifier?: string;
  workspaceSlug: string;
  path: string;
  provider?: string;
  phase?: "running" | "waiting_local_directory" | "completed" | "failed" | "cancelled";
  startedAt?: string;
}

export interface DynamicIslandSnapshot {
  items: DynamicIslandAlertPayload[];
  activeTasks?: DynamicIslandTaskItem[];
  watchedIssues?: DynamicIslandIssueItem[];
  watchedViews?: DynamicIslandViewKey[];
  statusAnimations?: Record<string, DynamicIslandAnimationMode>;
  animation?: DynamicIslandAnimationMode;
  viewCounts?: Record<string, number>;
  statusCatalog?: DynamicIslandStatusMeta[];
  activeIndex: number;
  mode: DynamicIslandMode;
}

const VALID_STATUS_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const VALID_CATEGORIES = new Set(["unstarted", "started", "done", "closed"]);
const LEGACY_VIEW_KEY_MAP: Record<string, string> = {
  working: "in_progress",
  completed: "done",
};

export function sanitizeDynamicIslandWatchedViews(
  value: unknown,
): DynamicIslandViewKey[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const raw = entry.trim();
    const mapped = LEGACY_VIEW_KEY_MAP[raw] ?? raw;
    if (!VALID_STATUS_KEY_RE.test(mapped) || seen.has(mapped)) continue;
    seen.add(mapped);
    out.push(mapped);
    if (out.length >= 24) break;
  }
  return out;
}

function sanitizeStatusCatalog(value: unknown): DynamicIslandStatusMeta[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: DynamicIslandStatusMeta[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const key = typeof raw.key === "string" ? raw.key.trim() : "";
    const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 64) : "";
    const category = typeof raw.category === "string" ? raw.category : "";
    if (!VALID_STATUS_KEY_RE.test(key) || !VALID_CATEGORIES.has(category) || seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      key,
      label: label || key,
      category: category as DynamicIslandStatusMeta["category"],
      ...(typeof raw.color === "string" && raw.color.trim()
        ? { color: raw.color.trim().slice(0, 32) }
        : {}),
      ...(typeof raw.icon === "string" && raw.icon.trim()
        ? { icon: raw.icon.trim().slice(0, 32) }
        : {}),
    });
    if (out.length >= 40) break;
  }
  return out;
}

function sanitizeWatchedIssues(value: unknown): DynamicIslandIssueItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: DynamicIslandIssueItem[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const issueId = typeof raw.issueId === "string" ? raw.issueId.trim() : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const status = typeof raw.status === "string" ? raw.status.trim() : "";
    const workspaceSlug = typeof raw.workspaceSlug === "string" ? raw.workspaceSlug.trim() : "";
    const path = typeof raw.path === "string" ? raw.path.trim() : "";
    if (!issueId || !title || !status || !workspaceSlug || !path || seen.has(issueId)) continue;
    seen.add(issueId);
    const identifier =
      typeof raw.identifier === "string" && raw.identifier.trim()
        ? truncateDynamicIslandText(raw.identifier.trim(), DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH)
        : undefined;
    out.push({
      issueId: issueId.slice(0, 128),
      ...(identifier ? { identifier } : {}),
      title: truncateDynamicIslandText(title, DYNAMIC_ISLAND_MAX_TITLE_LENGTH),
      status: status.slice(0, 64),
      workspaceSlug: workspaceSlug.slice(0, 128),
      path: path.slice(0, 512),
    });
    if (out.length >= 50) break;
  }
  return out;
}

export function sanitizeDynamicIslandViewCounts(
  value: unknown,
): DynamicIslandViewCountsPayload | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const sourceCounts =
    raw.counts && typeof raw.counts === "object"
      ? (raw.counts as Record<string, unknown>)
      : raw;
  const counts: Record<string, number> = {};
  for (const [key, count] of Object.entries(sourceCounts)) {
    if (!VALID_STATUS_KEY_RE.test(key)) continue;
    if (typeof count === "number" && Number.isFinite(count) && count >= 0) {
      counts[key] = Math.floor(count);
    }
  }
  const statuses = sanitizeStatusCatalog(raw.statuses);
  const issues = sanitizeWatchedIssues(raw.issues);
  return {
    counts,
    ...(statuses ? { statuses } : {}),
    ...(issues ? { issues } : {}),
  };
}

const VALID_ANIMATION_MODES = new Set<string>(DYNAMIC_ISLAND_ANIMATION_MODES);

export function sanitizeDynamicIslandAnimation(
  value: unknown,
): DynamicIslandAnimationMode {
  return typeof value === "string" && VALID_ANIMATION_MODES.has(value)
    ? (value as DynamicIslandAnimationMode)
    : DEFAULT_DYNAMIC_ISLAND_ANIMATION;
}

export function sanitizeDynamicIslandStatusAnimations(
  value: unknown,
  legacyAnimation?: unknown,
): Record<string, DynamicIslandAnimationMode> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (typeof legacyAnimation === "string" && VALID_ANIMATION_MODES.has(legacyAnimation)) {
      const mode = legacyAnimation as DynamicIslandAnimationMode;
      return {
        in_progress: mode,
        in_review: mode,
        pending_review: mode,
      };
    }
    return { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS };
  }
  const out: Record<string, DynamicIslandAnimationMode> = {};
  let count = 0;
  for (const [rawKey, rawMode] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!VALID_STATUS_KEY_RE.test(key)) continue;
    if (typeof rawMode !== "string" || !VALID_ANIMATION_MODES.has(rawMode)) continue;
    out[key] = rawMode as DynamicIslandAnimationMode;
    count += 1;
    if (count >= 64) break;
  }
  return out;
}

export function sanitizeDynamicIslandDismissedIssues(
  value: unknown,
): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  let count = 0;
  for (const [rawId, rawStatus] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const id = rawId.trim();
    const status = typeof rawStatus === "string" ? rawStatus.trim() : "";
    if (!id || id.length > 128 || !status || !VALID_STATUS_KEY_RE.test(status)) {
      continue;
    }
    out[id] = status;
    count += 1;
    if (count >= 200) break;
  }
  return out;
}

export function parseDynamicIslandPreferencesUpdate(
  value: unknown,
): DynamicIslandPreferencesUpdate | null {
  if (typeof value === "boolean") {
    return { enabled: value };
  }
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  const update: DynamicIslandPreferencesUpdate = {};
  if (candidate.enabled !== undefined) {
    if (typeof candidate.enabled !== "boolean") return null;
    update.enabled = candidate.enabled;
  }
  if (candidate.watchedViews !== undefined) {
    if (!Array.isArray(candidate.watchedViews)) return null;
    update.watchedViews = sanitizeDynamicIslandWatchedViews(candidate.watchedViews);
  }
  if (candidate.statusAnimations !== undefined) {
    if (
      !candidate.statusAnimations ||
      typeof candidate.statusAnimations !== "object" ||
      Array.isArray(candidate.statusAnimations)
    ) {
      return null;
    }
    const sanitized: Record<string, DynamicIslandAnimationMode> = {};
    for (const [rawKey, rawMode] of Object.entries(
      candidate.statusAnimations as Record<string, unknown>,
    )) {
      const key = rawKey.trim();
      if (
        !VALID_STATUS_KEY_RE.test(key) ||
        typeof rawMode !== "string" ||
        !VALID_ANIMATION_MODES.has(rawMode)
      ) {
        return null;
      }
      sanitized[key] = rawMode as DynamicIslandAnimationMode;
    }
    update.statusAnimations = sanitized;
  }
  if (candidate.dismissedIssues !== undefined) {
    if (
      !candidate.dismissedIssues ||
      typeof candidate.dismissedIssues !== "object" ||
      Array.isArray(candidate.dismissedIssues)
    ) {
      return null;
    }
    update.dismissedIssues = sanitizeDynamicIslandDismissedIssues(
      candidate.dismissedIssues,
    );
  }
  if (candidate.animation !== undefined) {
    if (
      typeof candidate.animation !== "string" ||
      !VALID_ANIMATION_MODES.has(candidate.animation)
    ) {
      return null;
    }
    update.animation = candidate.animation as DynamicIslandAnimationMode;
  }
  return update.enabled !== undefined ||
    update.watchedViews !== undefined ||
    update.statusAnimations !== undefined ||
    update.dismissedIssues !== undefined ||
    update.animation !== undefined
    ? update
    : null;
}

export type DynamicIslandAction =
  | { type: "open"; itemId: string }
  | { type: "open_task"; taskId: string }
  | { type: "open_issue"; issueId: string }
  | { type: "dismiss"; itemId: string }
  | { type: "dismiss_issue"; issueId: string }
  | { type: "dismiss_all" }
  | { type: "set_expanded"; expanded: boolean }
  | { type: "set_hover"; hovering: boolean }
  | { type: "select"; index: number }
  | { type: "focus_main" };

/**
 * Strips raw Multica mention URIs (`[@name](mention://...)`), markdown links,
 * and stray inline emphasis markers so alerts read cleanly inside the compact
 * Dynamic Island surface instead of leaking raw UUIDs.
 */
export function formatDynamicIslandText(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\(mention:\/\/[^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface DynamicIslandWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DynamicIslandBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const VALID_KINDS = new Set<string>(["needs_attention", "completed"]);
const VALID_REASONS = new Set<string>([
  "question",
  "blocked",
  "task_failed",
  "review_requested",
  "pending_review",
  "app_action",
  "mentioned",
  "assigned",
  "action_required",
  "issue_done",
  "ready_for_review",
  "task_completed",
  "children_done",
  "blockers_done",
  "quick_create_done",
]);

export function parseDynamicIslandKind(value: unknown): DynamicIslandKind | null {
  return typeof value === "string" && VALID_KINDS.has(value)
    ? (value as DynamicIslandKind)
    : null;
}

export function parseDynamicIslandAlertPayload(
  value: unknown,
): DynamicIslandAlertPayload | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;

  const kind = parseDynamicIslandKind(candidate.kind);
  if (!kind) return null;

  const reason =
    typeof candidate.reason === "string" && VALID_REASONS.has(candidate.reason)
      ? (candidate.reason as DynamicIslandReason)
      : null;
  if (!reason) return null;

  const slug = candidate.slug;
  const itemId = candidate.itemId;
  const issueKey = candidate.issueKey;
  const title = candidate.title;
  const body = candidate.body;
  const createdAt = candidate.createdAt;

  if (
    typeof slug !== "string" ||
    slug.length > 256 ||
    typeof itemId !== "string" ||
    !itemId.trim() ||
    itemId.length > 256 ||
    typeof issueKey !== "string" ||
    !issueKey.trim() ||
    issueKey.length > 256 ||
    typeof title !== "string" ||
    !title.trim() ||
    typeof body !== "string" ||
    typeof createdAt !== "string" ||
    createdAt.length > 128
  ) {
    return null;
  }

  let issueIdentifier: string | undefined;
  if (candidate.issueIdentifier !== undefined) {
    if (typeof candidate.issueIdentifier !== "string") {
      return null;
    }
    const trimmed = candidate.issueIdentifier.trim();
    if (trimmed) {
      issueIdentifier = truncateDynamicIslandText(
        trimmed,
        DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH,
      );
    }
  }

  const actorName =
    typeof candidate.actorName === "string" && candidate.actorName.trim()
      ? truncateDynamicIslandText(candidate.actorName.trim(), 64)
      : undefined;
  const actorAvatarUrl =
    typeof candidate.actorAvatarUrl === "string" &&
    candidate.actorAvatarUrl.trim() &&
    candidate.actorAvatarUrl.trim().length <= 2048
      ? candidate.actorAvatarUrl.trim()
      : undefined;
  const actorType =
    candidate.actorType === "agent" ||
    candidate.actorType === "member" ||
    candidate.actorType === "system"
      ? candidate.actorType
      : undefined;

  return {
    slug,
    itemId: itemId.trim(),
    issueKey: issueKey.trim(),
    ...(issueIdentifier ? { issueIdentifier } : {}),
    ...(actorName ? { actorName } : {}),
    ...(actorAvatarUrl ? { actorAvatarUrl } : {}),
    ...(actorType ? { actorType } : {}),
    kind,
    reason,
    title: truncateDynamicIslandText(
      title.trim(),
      DYNAMIC_ISLAND_MAX_TITLE_LENGTH,
    ),
    body: truncateDynamicIslandText(body, DYNAMIC_ISLAND_MAX_BODY_LENGTH),
    createdAt,
  };
}

export function parseDynamicIslandAction(
  value: unknown,
): DynamicIslandAction | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  switch (candidate.type) {
    case "open":
    case "dismiss":
      if (
        typeof candidate.itemId !== "string" ||
        !candidate.itemId.trim() ||
        candidate.itemId.length > 256
      ) {
        return null;
      }
      return { type: candidate.type, itemId: candidate.itemId.trim() };
    case "open_task":
      if (
        typeof candidate.taskId !== "string" ||
        !candidate.taskId.trim() ||
        candidate.taskId.length > 128
      ) {
        return null;
      }
      return { type: "open_task", taskId: candidate.taskId.trim() };
    case "open_issue":
    case "dismiss_issue":
      if (
        typeof candidate.issueId !== "string" ||
        !candidate.issueId.trim() ||
        candidate.issueId.length > 128
      ) {
        return null;
      }
      return { type: candidate.type, issueId: candidate.issueId.trim() };
    case "dismiss_all":
      return { type: "dismiss_all" };
    case "focus_main":
      return { type: "focus_main" };
    case "set_expanded":
      if (typeof candidate.expanded !== "boolean") return null;
      return { type: "set_expanded", expanded: candidate.expanded };
    case "set_hover":
      if (typeof candidate.hovering !== "boolean") return null;
      return { type: "set_hover", hovering: candidate.hovering };
    case "select":
      if (
        typeof candidate.index !== "number" ||
        !Number.isInteger(candidate.index) ||
        candidate.index < 0 ||
        candidate.index > 100
      ) {
        return null;
      }
      return { type: "select", index: candidate.index };
    default:
      return null;
  }
}

// Fixed overlay window geometry (CodeIsland pattern): keeping the native
// BrowserWindow at a constant size eliminates DWM/compositor resize flicker
// and mid-animation clipping when morphing between idle, compact, and expanded.
export const DYNAMIC_ISLAND_WINDOW_SIZE = { width: 520, height: 420 } as const;
export const DYNAMIC_ISLAND_TOP_MARGIN_PX = 0;

// Approximate visible notch dimensions (excluding outer transparent shadow
// padding and concave ears) for accurate main-process mouse pass-through.
export const DYNAMIC_ISLAND_SURFACE_SIZES = {
  idleCompact: { width: 204, height: 34 },
  idleExpanded: { width: 428, height: 220 },
  compact: { width: 396, height: 38 },
  expanded: { width: 472, height: 392 },
} as const;

/**
 * Computes fixed top-center overlay window bounds on the primary display work
 * area with generous transparent margin around every capsule state so soft
 * elevation shadows never clip against the native BrowserWindow frame and
 * morphing never resizes the native window.
 */
export function computeDynamicIslandBounds(
  workArea: DynamicIslandWorkArea,
  _mode: DynamicIslandMode,
): DynamicIslandBounds {
  const width = Math.min(
    DYNAMIC_ISLAND_WINDOW_SIZE.width,
    Math.max(200, workArea.width),
  );
  const height = Math.min(
    DYNAMIC_ISLAND_WINDOW_SIZE.height,
    Math.max(120, workArea.height),
  );
  const x = workArea.x + Math.round((workArea.width - width) / 2);
  const y = workArea.y + DYNAMIC_ISLAND_TOP_MARGIN_PX;
  return { x, y, width, height };
}
