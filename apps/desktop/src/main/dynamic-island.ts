import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  DEFAULT_DYNAMIC_ISLAND_ANIMATION,
  DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
  DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  DYNAMIC_ISLAND_SURFACE_SIZES,
  sanitizeDynamicIslandAnimation,
  sanitizeDynamicIslandDismissedIssues,
  sanitizeDynamicIslandStatusAnimations,
  sanitizeDynamicIslandWatchedViews,
  type DynamicIslandAction,
  type DynamicIslandAlertPayload,
  type DynamicIslandAnimationMode,
  type DynamicIslandBounds,
  type DynamicIslandIssueItem,
  type DynamicIslandKind,
  type DynamicIslandMode,
  type DynamicIslandPreferences,
  type DynamicIslandPreferencesUpdate,
  type DynamicIslandSnapshot,
  type DynamicIslandStatusMeta,
  type DynamicIslandTaskItem,
  type DynamicIslandViewCountsPayload,
  type DynamicIslandViewKey,
} from "../shared/dynamic-island";

export interface DynamicIslandMouseWindow {
  isDestroyed: () => boolean;
  setIgnoreMouseEvents: (ignore: boolean, options?: { forward: boolean }) => void;
}

/**
 * Electron only forwards mouse-move events when `ignore: true` on macOS and
 * Windows. On Linux, `forward: true` is ignored and all mouse events are
 * dropped, which would make the Dynamic Island permanently unclickable.
 */
export function supportsMousePassThroughForwarding(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "darwin" || platform === "win32";
}

export function applyDynamicIslandMousePassThrough(
  window: DynamicIslandMouseWindow | null,
  ignore: boolean,
  platform: NodeJS.Platform = process.platform,
): void {
  if (!window || window.isDestroyed()) return;
  if (ignore && supportsMousePassThroughForwarding(platform)) {
    window.setIgnoreMouseEvents(true, { forward: true });
  } else {
    window.setIgnoreMouseEvents(false);
  }
}

const SURFACE_TOP_PADDING_PX = 0;

/**
 * Checks whether a screen-space cursor coordinate lies inside the visible
 * Dynamic Island capsule (centered horizontally inside the fixed transparent
 * overlay window, excluding shadow padding).
 */
export function isPointInsideDynamicIslandSurface(
  point: { x: number; y: number },
  bounds: DynamicIslandBounds,
  mode: DynamicIslandMode,
  hasItems = true,
): boolean {
  const surface =
    mode === "expanded"
      ? hasItems
        ? DYNAMIC_ISLAND_SURFACE_SIZES.expanded
        : DYNAMIC_ISLAND_SURFACE_SIZES.idleExpanded
      : hasItems
        ? DYNAMIC_ISLAND_SURFACE_SIZES.compact
        : DYNAMIC_ISLAND_SURFACE_SIZES.idleCompact;
  const width = Math.min(surface.width, bounds.width);
  const height = Math.min(surface.height, Math.max(0, bounds.height - SURFACE_TOP_PADDING_PX));
  const left = bounds.x + Math.round((bounds.width - width) / 2);
  const right = left + width;
  const top = bounds.y + SURFACE_TOP_PADDING_PX;
  const bottom = top + height;
  return (
    point.x >= left &&
    point.x <= right &&
    point.y >= top &&
    point.y <= bottom
  );
}

export const DEFAULT_DYNAMIC_ISLAND_PREFERENCES: DynamicIslandPreferences = {
  enabled: true,
  watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
  statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
  dismissedIssues: {},
  animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
};

export const DYNAMIC_ISLAND_CONTRACT_MS = 6_000;
export const DYNAMIC_ISLAND_COMPLETED_DISMISS_MS = 20_000;
const MAX_ACTIVE_ITEMS = 8;
const MAX_SEEN_IDS = 1_000;

export function dynamicIslandPreferencesPath(userDataPath: string): string {
  return join(userDataPath, "dynamic-island-preferences.json");
}

function parseDynamicIslandPreferences(value: unknown): DynamicIslandPreferences {
  if (!value || typeof value !== "object") {
    return {
      enabled: DEFAULT_DYNAMIC_ISLAND_PREFERENCES.enabled,
      watchedViews: [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
      statusAnimations: { ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS },
      animation: DEFAULT_DYNAMIC_ISLAND_ANIMATION,
    };
  }
  const candidate = value as {
    enabled?: unknown;
    watchedViews?: unknown;
    statusAnimations?: unknown;
    dismissedIssues?: unknown;
    animation?: unknown;
  };
  return {
    enabled:
      typeof candidate.enabled === "boolean"
        ? candidate.enabled
        : DEFAULT_DYNAMIC_ISLAND_PREFERENCES.enabled,
    watchedViews: sanitizeDynamicIslandWatchedViews(candidate.watchedViews),
    statusAnimations: sanitizeDynamicIslandStatusAnimations(
      candidate.statusAnimations,
      candidate.animation,
    ),
    dismissedIssues: sanitizeDynamicIslandDismissedIssues(
      candidate.dismissedIssues,
    ),
    animation: sanitizeDynamicIslandAnimation(candidate.animation),
  };
}

/**
 * Reads preferences synchronously during app boot so the main process knows
 * whether the Dynamic Island is enabled before any IPC message arrives.
 */
export function loadDynamicIslandPreferencesSync(
  filePath: string,
): DynamicIslandPreferences {
  try {
    return parseDynamicIslandPreferences(
      JSON.parse(readFileSync(filePath, "utf-8")),
    );
  } catch {
    return { ...DEFAULT_DYNAMIC_ISLAND_PREFERENCES };
  }
}

export async function loadDynamicIslandPreferences(
  filePath: string,
): Promise<DynamicIslandPreferences> {
  try {
    return parseDynamicIslandPreferences(
      JSON.parse(await readFile(filePath, "utf-8")),
    );
  } catch {
    return { ...DEFAULT_DYNAMIC_ISLAND_PREFERENCES };
  }
}

export async function saveDynamicIslandPreferences(
  filePath: string,
  preferences: DynamicIslandPreferences,
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify(preferences, null, 2), "utf-8");
    await rename(temporaryPath, filePath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => {});
    throw error;
  }
}

/**
 * Owns serialized read/write access to the Dynamic Island preference file so
 * startup has no async race and rapid concurrent toggles never collide on temp
 * files or leave memory and disk out of sync.
 */
export class DynamicIslandPreferencesStore {
  private current: DynamicIslandPreferences;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {
    this.current = loadDynamicIslandPreferencesSync(filePath);
  }

  getCurrent(): DynamicIslandPreferences {
    return {
      enabled: this.current.enabled,
      watchedViews: [...this.current.watchedViews],
      statusAnimations: { ...this.current.statusAnimations },
      dismissedIssues: { ...(this.current.dismissedIssues ?? {}) },
      animation: this.current.animation,
    };
  }

  update(patch: DynamicIslandPreferencesUpdate): Promise<DynamicIslandPreferences> {
    const next: DynamicIslandPreferences = {
      enabled:
        typeof patch.enabled === "boolean"
          ? patch.enabled
          : this.current.enabled,
      watchedViews:
        patch.watchedViews !== undefined
          ? sanitizeDynamicIslandWatchedViews(patch.watchedViews)
          : [...this.current.watchedViews],
      statusAnimations:
        patch.statusAnimations !== undefined
          ? sanitizeDynamicIslandStatusAnimations(patch.statusAnimations)
          : { ...this.current.statusAnimations },
      dismissedIssues:
        patch.dismissedIssues !== undefined
          ? sanitizeDynamicIslandDismissedIssues(patch.dismissedIssues)
          : { ...(this.current.dismissedIssues ?? {}) },
      animation:
        patch.animation !== undefined
          ? sanitizeDynamicIslandAnimation(patch.animation)
          : this.current.animation,
    };
    const run = this.writeChain.then(async () => {
      await saveDynamicIslandPreferences(this.filePath, next);
      this.current = next;
      return this.getCurrent();
    });
    // Keep the chain alive after a failed disk write so later saves can retry.
    this.writeChain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  setEnabled(enabled: boolean): Promise<DynamicIslandPreferences> {
    return this.update({ enabled });
  }
}

export interface DynamicIslandStateManagerOptions {
  initialEnabled?: boolean;
  initialWatchedViews?: DynamicIslandViewKey[];
  initialStatusAnimations?: Record<string, DynamicIslandAnimationMode>;
  initialDismissedIssues?: Record<string, string>;
  initialAnimation?: DynamicIslandAnimationMode;
  contractDelayMs?: number;
  completedDismissDelayMs?: number;
  isPointerInside?: (mode: DynamicIslandMode, hasContent: boolean) => boolean;
  onStateChange: (snapshot: DynamicIslandSnapshot) => void;
  onDismissedIssuesChange?: (dismissed: Record<string, string>) => void;
  onOpenItem: (item: DynamicIslandAlertPayload) => void;
  onOpenTask?: (task: DynamicIslandTaskItem) => void;
  onOpenIssue?: (issue: DynamicIslandIssueItem) => void;
  onFocusMain?: () => void;
}

/**
 * Pure main-process state machine for the Desktop Dynamic Island.
 * Owns multi-window item deduplication, active alert queue ordering,
 * compact/expanded lifecycle timers, and hover pause behavior.
 */
export class DynamicIslandStateManager {
  private enabled: boolean;
  private watchedViews: DynamicIslandViewKey[];
  private statusAnimations: Record<string, DynamicIslandAnimationMode>;
  private animation: DynamicIslandAnimationMode;
  private viewCounts: Record<string, number> = {};
  private statusCatalog: DynamicIslandStatusMeta[] = [];
  private watchedIssues: DynamicIslandIssueItem[] = [];
  private readonly dismissedWatchedIssues = new Map<string, string>();
  private items: DynamicIslandAlertPayload[] = [];
  private readonly activeTasksByWindow = new Map<number, DynamicIslandTaskItem[]>();
  private activeIndex = 0;
  private mode: DynamicIslandMode = "compact";
  private hovering = false;
  private readonly seenItemIds = new Set<string>();
  private readonly presentedItemIds = new Set<string>();
  private contractTimer: ReturnType<typeof setTimeout> | null = null;
  private dismissTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly contractDelayMs: number;
  private readonly completedDismissDelayMs: number;
  private readonly isPointerInside?: (mode: DynamicIslandMode, hasContent: boolean) => boolean;
  private readonly onStateChange: (snapshot: DynamicIslandSnapshot) => void;
  private readonly onDismissedIssuesChange?: (dismissed: Record<string, string>) => void;
  private readonly onOpenItem: (item: DynamicIslandAlertPayload) => void;
  private readonly onOpenTask?: (task: DynamicIslandTaskItem) => void;
  private readonly onOpenIssue?: (issue: DynamicIslandIssueItem) => void;
  private readonly onFocusMain?: () => void;

  constructor(options: DynamicIslandStateManagerOptions) {
    this.enabled = options.initialEnabled ?? true;
    this.watchedViews = options.initialWatchedViews
      ? sanitizeDynamicIslandWatchedViews(options.initialWatchedViews)
      : [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS];
    this.animation = sanitizeDynamicIslandAnimation(options.initialAnimation);
    this.statusAnimations = sanitizeDynamicIslandStatusAnimations(
      options.initialStatusAnimations,
      options.initialAnimation,
    );
    const sanitizedDismissed = sanitizeDynamicIslandDismissedIssues(
      options.initialDismissedIssues,
    );
    for (const [id, status] of Object.entries(sanitizedDismissed)) {
      this.dismissedWatchedIssues.set(id, status);
    }
    this.contractDelayMs = options.contractDelayMs ?? DYNAMIC_ISLAND_CONTRACT_MS;
    this.completedDismissDelayMs =
      options.completedDismissDelayMs ?? DYNAMIC_ISLAND_COMPLETED_DISMISS_MS;
    this.isPointerInside = options.isPointerInside;
    this.onStateChange = options.onStateChange;
    this.onDismissedIssuesChange = options.onDismissedIssuesChange;
    this.onOpenItem = options.onOpenItem;
    this.onOpenTask = options.onOpenTask;
    this.onOpenIssue = options.onOpenIssue;
    this.onFocusMain = options.onFocusMain;
  }

  setWatchedViews(views: DynamicIslandViewKey[]): void {
    const next = sanitizeDynamicIslandWatchedViews(views);
    if (next.join(",") === this.watchedViews.join(",")) return;
    this.watchedViews = next;
    this.emit();
  }

  setStatusAnimations(
    statusAnimations: Record<string, DynamicIslandAnimationMode>,
  ): void {
    const next = sanitizeDynamicIslandStatusAnimations(statusAnimations);
    if (JSON.stringify(next) === JSON.stringify(this.statusAnimations)) return;
    this.statusAnimations = next;
    this.emit();
  }

  setAnimation(animation: DynamicIslandAnimationMode): void {
    const next = sanitizeDynamicIslandAnimation(animation);
    if (next === this.animation) return;
    this.animation = next;
    this.emit();
  }

  setViewCounts(payload: DynamicIslandViewCountsPayload): void {
    const prevKey = JSON.stringify({
      c: this.viewCounts,
      s: this.statusCatalog,
      i: this.watchedIssues,
    });
    this.viewCounts = { ...payload.counts };
    if (payload.statuses) {
      this.statusCatalog = payload.statuses;
    }
    if (payload.issues) {
      let dismissedChanged = false;
      const incomingIds = new Set(payload.issues.map((issue) => issue.issueId));
      // Only prune vanished IDs when we actually received a non-empty snapshot,
      // so transient empty payloads on boot/workspace switch do not wipe persisted dismissals.
      if (payload.issues.length > 0) {
        for (const dismissedId of this.dismissedWatchedIssues.keys()) {
          if (!incomingIds.has(dismissedId)) {
            this.dismissedWatchedIssues.delete(dismissedId);
            dismissedChanged = true;
          }
        }
      }
      this.watchedIssues = payload.issues.filter((issue) => {
        const dismissedStatus = this.dismissedWatchedIssues.get(issue.issueId);
        if (dismissedStatus === undefined) return true;
        if (dismissedStatus !== issue.status) {
          this.dismissedWatchedIssues.delete(issue.issueId);
          dismissedChanged = true;
          return true;
        }
        return false;
      });
      if (dismissedChanged) {
        this.emitDismissedIssues();
      }
    }
    const nextKey = JSON.stringify({
      c: this.viewCounts,
      s: this.statusCatalog,
      i: this.watchedIssues,
    });
    if (nextKey !== prevKey && this.enabled) {
      this.emit();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isHovering(): boolean {
    return this.hovering;
  }

  setEnabled(enabled: boolean): void {
    const changed = this.enabled !== enabled;
    this.enabled = enabled;
    if (!enabled) {
      this.clearTimers();
      this.items = [];
      this.activeIndex = 0;
      this.mode = "compact";
      this.hovering = false;
      this.emit();
      return;
    }
    if (changed) {
      this.emit();
    }
  }

  private mergedActiveTasks(): DynamicIslandTaskItem[] {
    const out: DynamicIslandTaskItem[] = [];
    const seen = new Set<string>();
    for (const tasks of this.activeTasksByWindow.values()) {
      for (const task of tasks) {
        if (task.phase && task.phase !== "running" && task.phase !== "waiting_local_directory") {
          continue;
        }
        if (seen.has(task.taskId)) continue;
        seen.add(task.taskId);
        out.push(task);
      }
    }
    return out;
  }

  setActiveTasksForWindow(windowId: number, tasks: DynamicIslandTaskItem[]): void {
    const prevKey = this.mergedActiveTasks()
      .map((t) => `${t.taskId}:${t.phase ?? ""}:${t.title}`)
      .join("|");
    if (tasks.length === 0) {
      this.activeTasksByWindow.delete(windowId);
    } else {
      this.activeTasksByWindow.set(windowId, tasks);
    }
    const nextKey = this.mergedActiveTasks()
      .map((t) => `${t.taskId}:${t.phase ?? ""}:${t.title}`)
      .join("|");
    if (prevKey !== nextKey && this.enabled) {
      this.emit();
    }
  }

  clearActiveTasksForWindow(windowId: number): void {
    this.setActiveTasksForWindow(windowId, []);
  }

  /**
   * View counts come from a workspace-wide status aggregate that knows nothing
   * about cards the user closed with the × button. Subtract each dismissed
   * issue from its status bucket so the compact pill matches what is listed.
   */
  private effectiveViewCounts(): Record<string, number> {
    const counts = { ...this.viewCounts };
    for (const status of this.dismissedWatchedIssues.values()) {
      if (typeof counts[status] === "number") {
        counts[status] = Math.max(0, counts[status] - 1);
      }
    }
    return counts;
  }

  getSnapshot(): DynamicIslandSnapshot {
    return {
      items: [...this.items],
      activeTasks: this.mergedActiveTasks(),
      watchedIssues: [...this.watchedIssues],
      watchedViews: [...this.watchedViews],
      statusAnimations: { ...this.statusAnimations },
      animation: this.animation,
      viewCounts: this.effectiveViewCounts(),
      statusCatalog: [...this.statusCatalog],
      activeIndex: this.activeIndex,
      mode: this.mode,
    };
  }

  /**
   * True when the Dynamic Island already handled this `itemId`, allowing
   * `notification:show` to skip emitting a duplicate native OS banner.
   */
  wasItemPresented(itemId: string): boolean {
    return this.presentedItemIds.has(itemId.trim());
  }

  push(payload: DynamicIslandAlertPayload, options?: { bypassDedupe?: boolean }): boolean {
    if (!this.enabled) return false;
    const bypassDedupe = options?.bypassDedupe === true;
    if (!bypassDedupe && this.seenItemIds.has(payload.itemId)) {
      return false;
    }

    if (!bypassDedupe) {
      this.rememberId(this.seenItemIds, payload.itemId);
      this.rememberId(this.presentedItemIds, payload.itemId);
    }

    // Replace any older pending alert for the same issue so the pill stays lean.
    const nextItems = this.items.filter((existing) => existing.issueKey !== payload.issueKey);
    nextItems.unshift(payload);
    if (nextItems.length > MAX_ACTIVE_ITEMS) {
      nextItems.length = MAX_ACTIVE_ITEMS;
    }

    this.items = nextItems;
    this.activeIndex = 0;
    // Never auto-expand: keep the compact view-count summary unless the user
    // explicitly opens the notch.
    this.emit();
    this.rescheduleTimers();
    return true;
  }

  pushPreview(kind: DynamicIslandKind, locale: string): boolean {
    const isZh = locale.toLowerCase().startsWith("zh");
    const now = new Date().toISOString();
    const id = `preview-${kind}-${Date.now()}`;
    const payload: DynamicIslandAlertPayload =
      kind === "needs_attention"
        ? {
            slug: "",
            itemId: id,
            issueKey: id,
            issueIdentifier: "DION-9",
            kind: "needs_attention",
            reason: "question",
            title: isZh ? "桌面灵动岛提醒预览" : "Dynamic Island Preview",
            body: isZh
              ? "智能体正在等待你的确认，点击即可快速处理。"
              : "An agent is waiting for your decision. Click to respond.",
            createdAt: now,
          }
        : {
            slug: "",
            itemId: id,
            issueKey: id,
            issueIdentifier: "DION-9",
            kind: "completed",
            reason: "issue_done",
            title: isZh ? "需求已完成并准备好验收" : "Requirement Completed",
            body: isZh
              ? "所有变更与验证已通过，点击查看交付结果。"
              : "All changes and checks have finished. Click to view.",
            createdAt: now,
          };

    return this.push(payload, { bypassDedupe: true });
  }

  private hasVisibleContent(excludingItemCount = 0): boolean {
    return (
      this.items.length > excludingItemCount ||
      this.mergedActiveTasks().length > 0 ||
      this.watchedIssues.length > 0
    );
  }

  handleAction(action: DynamicIslandAction): void {
    switch (action.type) {
      case "open": {
        const item = this.items.find((entry) => entry.itemId === action.itemId);
        if (!item) return;
        const hasContent = this.hasVisibleContent(1);
        this.hovering = this.isPointerInside
          ? this.isPointerInside(this.mode, hasContent)
          : false;
        this.removeItem(action.itemId);
        this.onOpenItem(item);
        return;
      }
      case "open_task": {
        const task = this.mergedActiveTasks().find((entry) => entry.taskId === action.taskId);
        if (!task) return;
        this.mode = "compact";
        this.hovering = this.isPointerInside
          ? this.isPointerInside("compact", this.hasVisibleContent())
          : false;
        this.emit();
        this.onOpenTask?.(task);
        return;
      }
      case "open_issue": {
        const issue = this.watchedIssues.find((entry) => entry.issueId === action.issueId);
        if (!issue) return;
        this.mode = "compact";
        this.hovering = this.isPointerInside
          ? this.isPointerInside("compact", this.hasVisibleContent())
          : false;
        this.emit();
        this.onOpenIssue?.(issue);
        return;
      }
      case "dismiss": {
        const hasContent = this.hasVisibleContent(1);
        if (this.isPointerInside) {
          this.hovering = this.isPointerInside(this.mode, hasContent);
        }
        this.removeItem(action.itemId);
        return;
      }
      case "dismiss_issue": {
        const target = this.watchedIssues.find(
          (entry) => entry.issueId === action.issueId,
        );
        if (!target) return;
        this.dismissedWatchedIssues.set(target.issueId, target.status);
        this.emitDismissedIssues();
        this.watchedIssues = this.watchedIssues.filter(
          (entry) => entry.issueId !== action.issueId,
        );
        if (this.isPointerInside) {
          this.hovering = this.isPointerInside(
            this.mode,
            this.hasVisibleContent(),
          );
        }
        this.emit();
        return;
      }
      case "dismiss_all":
        this.clearTimers();
        this.items = [];
        this.activeIndex = 0;
        this.mode = "compact";
        this.hovering = false;
        this.emit();
        return;
      case "set_expanded":
        this.mode = action.expanded ? "expanded" : "compact";
        if (!action.expanded) {
          // Contracting can move the capsule out from under the cursor without
          // firing pointerleave; reconcile against the shrunken surface.
          this.hovering = this.isPointerInside
            ? this.isPointerInside("compact", this.hasVisibleContent())
            : false;
        }
        this.emit();
        this.rescheduleTimers();
        return;
      case "set_hover":
        this.hovering = action.hovering;
        this.rescheduleTimers();
        return;
      case "select":
        if (this.items.length === 0) return;
        this.activeIndex = Math.max(0, Math.min(action.index, this.items.length - 1));
        this.emit();
        this.rescheduleTimers();
        return;
      case "focus_main":
        this.mode = "compact";
        this.hovering = this.isPointerInside
          ? this.isPointerInside("compact", this.hasVisibleContent())
          : false;
        this.emit();
        this.onFocusMain?.();
        return;
    }
  }

  clearForSessionReset(): void {
    this.clearTimers();
    this.items = [];
    this.activeTasksByWindow.clear();
    this.watchedIssues = [];
    this.dismissedWatchedIssues.clear();
    this.emitDismissedIssues();
    this.viewCounts = {};
    this.statusCatalog = [];
    this.activeIndex = 0;
    this.mode = "compact";
    this.hovering = false;
    this.seenItemIds.clear();
    this.presentedItemIds.clear();
    this.emit();
  }

  dispose(): void {
    this.clearTimers();
  }

  private removeItem(itemId: string): void {
    const idx = this.items.findIndex((entry) => entry.itemId === itemId);
    if (idx === -1) return;
    this.items = this.items.filter((entry) => entry.itemId !== itemId);
    if (this.items.length === 0) {
      this.clearTimers();
      this.activeIndex = 0;
      this.mode = "compact";
      this.hovering = false;
      this.emit();
      return;
    }
    if (this.activeIndex >= this.items.length) {
      this.activeIndex = this.items.length - 1;
    }
    this.emit();
    this.rescheduleTimers();
  }

  private rescheduleTimers(): void {
    this.clearTimers();
    if (this.hovering || this.items.length === 0) return;

    if (this.mode === "expanded") {
      this.contractTimer = setTimeout(() => {
        this.contractTimer = null;
        if (this.hovering || this.items.length === 0) return;
        this.mode = "compact";
        this.emit();
        this.rescheduleTimers();
      }, this.contractDelayMs);
      return;
    }

    const active = this.items[this.activeIndex];
    if (active?.kind === "completed") {
      this.dismissTimer = setTimeout(() => {
        this.dismissTimer = null;
        if (this.hovering) return;
        this.removeItem(active.itemId);
      }, this.completedDismissDelayMs);
    }
  }

  private clearTimers(): void {
    if (this.contractTimer) {
      clearTimeout(this.contractTimer);
      this.contractTimer = null;
    }
    if (this.dismissTimer) {
      clearTimeout(this.dismissTimer);
      this.dismissTimer = null;
    }
  }

  private rememberId(set: Set<string>, id: string): void {
    set.add(id);
    if (set.size > MAX_SEEN_IDS) {
      const oldest = set.values().next().value;
      if (typeof oldest === "string") set.delete(oldest);
    }
  }

  private emitDismissedIssues(): void {
    if (!this.onDismissedIssuesChange) return;
    const out: Record<string, string> = {};
    for (const [id, status] of this.dismissedWatchedIssues.entries()) {
      out[id] = status;
    }
    this.onDismissedIssuesChange(out);
  }

  private emit(): void {
    this.onStateChange(this.getSnapshot());
  }
}
