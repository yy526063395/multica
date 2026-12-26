import {
  DYNAMIC_ISLAND_MAX_BODY_LENGTH,
  DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH,
  DYNAMIC_ISLAND_MAX_TITLE_LENGTH,
  truncateDynamicIslandText,
  type DynamicIslandAlertPayload,
  type DynamicIslandKind,
  type DynamicIslandPreferences,
  type DynamicIslandReason,
} from "@multica/core/platform";

export type {
  DynamicIslandAlertPayload,
  DynamicIslandKind,
  DynamicIslandPreferences,
  DynamicIslandReason,
};

export const DYNAMIC_ISLAND_WINDOW_ARGUMENT = "--multica-island-window";
export const DYNAMIC_ISLAND_PUSH_CHANNEL = "dynamic-island:push";
export const DYNAMIC_ISLAND_STATE_CHANNEL = "dynamic-island:state";
export const DYNAMIC_ISLAND_GET_STATE_CHANNEL = "dynamic-island:get-state";
export const DYNAMIC_ISLAND_ACTION_CHANNEL = "dynamic-island:action";
export const DYNAMIC_ISLAND_PREFS_GET_CHANNEL = "dynamic-island:prefs-get";
export const DYNAMIC_ISLAND_PREFS_SET_CHANNEL = "dynamic-island:prefs-set";
export const DYNAMIC_ISLAND_PREVIEW_CHANNEL = "dynamic-island:preview";

export type DynamicIslandMode = "compact" | "expanded";

export interface DynamicIslandSnapshot {
  items: DynamicIslandAlertPayload[];
  activeIndex: number;
  mode: DynamicIslandMode;
}

export type DynamicIslandAction =
  | { type: "open"; itemId: string }
  | { type: "dismiss"; itemId: string }
  | { type: "dismiss_all" }
  | { type: "set_expanded"; expanded: boolean }
  | { type: "set_hover"; hovering: boolean }
  | { type: "select"; index: number };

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

  return {
    slug,
    itemId: itemId.trim(),
    issueKey: issueKey.trim(),
    ...(issueIdentifier ? { issueIdentifier } : {}),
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
    case "dismiss_all":
      return { type: "dismiss_all" };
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

const COMPACT_SIZE = { width: 324, height: 68 } as const;
const EXPANDED_SIZE = { width: 428, height: 184 } as const;
const TOP_MARGIN_PX = 8;

/**
 * Computes top-center window bounds on the primary display work area with
 * generous transparent margin around the pill so soft elevation shadows never
 * clip against the native BrowserWindow frame.
 */
export function computeDynamicIslandBounds(
  workArea: DynamicIslandWorkArea,
  mode: DynamicIslandMode,
): DynamicIslandBounds {
  const target = mode === "expanded" ? EXPANDED_SIZE : COMPACT_SIZE;
  const width = Math.min(target.width, Math.max(200, workArea.width));
  const height = Math.min(target.height, Math.max(56, workArea.height));
  const x = workArea.x + Math.round((workArea.width - width) / 2);
  const y = workArea.y + TOP_MARGIN_PX;
  return { x, y, width, height };
}
