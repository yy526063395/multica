import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  DynamicIslandAction,
  DynamicIslandAlertPayload,
  DynamicIslandBounds,
  DynamicIslandKind,
  DynamicIslandMode,
  DynamicIslandPreferences,
  DynamicIslandSnapshot,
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

const SURFACE_INSET_PX = 8;
const COMPACT_SURFACE_HEIGHT_PX = 44;

/**
 * Checks whether a screen-space cursor coordinate lies inside the visible
 * Dynamic Island capsule (excluding the transparent shadow padding).
 */
export function isPointInsideDynamicIslandSurface(
  point: { x: number; y: number },
  bounds: DynamicIslandBounds,
  mode: DynamicIslandMode,
): boolean {
  const left = bounds.x + SURFACE_INSET_PX;
  const right = bounds.x + bounds.width - SURFACE_INSET_PX;
  const top = bounds.y + SURFACE_INSET_PX;
  const bottom =
    mode === "compact"
      ? Math.min(bounds.y + bounds.height - SURFACE_INSET_PX, top + COMPACT_SURFACE_HEIGHT_PX)
      : bounds.y + bounds.height - SURFACE_INSET_PX;
  return (
    point.x >= left &&
    point.x <= right &&
    point.y >= top &&
    point.y <= bottom
  );
}

export const DEFAULT_DYNAMIC_ISLAND_PREFERENCES: DynamicIslandPreferences = {
  enabled: true,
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
    return { ...DEFAULT_DYNAMIC_ISLAND_PREFERENCES };
  }
  const candidate = value as { enabled?: unknown };
  return {
    enabled:
      typeof candidate.enabled === "boolean"
        ? candidate.enabled
        : DEFAULT_DYNAMIC_ISLAND_PREFERENCES.enabled,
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
    return { ...this.current };
  }

  setEnabled(enabled: boolean): Promise<DynamicIslandPreferences> {
    const next: DynamicIslandPreferences = { enabled };
    const run = this.writeChain.then(async () => {
      await saveDynamicIslandPreferences(this.filePath, next);
      this.current = next;
      return { ...this.current };
    });
    // Keep the chain alive after a failed disk write so later saves can retry.
    this.writeChain = run.then(
      () => {},
      () => {},
    );
    return run;
  }
}

export interface DynamicIslandStateManagerOptions {
  initialEnabled?: boolean;
  contractDelayMs?: number;
  completedDismissDelayMs?: number;
  isPointerInside?: (mode: DynamicIslandMode) => boolean;
  onStateChange: (snapshot: DynamicIslandSnapshot) => void;
  onOpenItem: (item: DynamicIslandAlertPayload) => void;
}

/**
 * Pure main-process state machine for the Desktop Dynamic Island.
 * Owns multi-window item deduplication, active alert queue ordering,
 * compact/expanded lifecycle timers, and hover pause behavior.
 */
export class DynamicIslandStateManager {
  private enabled: boolean;
  private items: DynamicIslandAlertPayload[] = [];
  private activeIndex = 0;
  private mode: DynamicIslandMode = "compact";
  private hovering = false;
  private readonly seenItemIds = new Set<string>();
  private readonly presentedItemIds = new Set<string>();
  private contractTimer: ReturnType<typeof setTimeout> | null = null;
  private dismissTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly contractDelayMs: number;
  private readonly completedDismissDelayMs: number;
  private readonly isPointerInside?: (mode: DynamicIslandMode) => boolean;
  private readonly onStateChange: (snapshot: DynamicIslandSnapshot) => void;
  private readonly onOpenItem: (item: DynamicIslandAlertPayload) => void;

  constructor(options: DynamicIslandStateManagerOptions) {
    this.enabled = options.initialEnabled ?? true;
    this.contractDelayMs = options.contractDelayMs ?? DYNAMIC_ISLAND_CONTRACT_MS;
    this.completedDismissDelayMs =
      options.completedDismissDelayMs ?? DYNAMIC_ISLAND_COMPLETED_DISMISS_MS;
    this.isPointerInside = options.isPointerInside;
    this.onStateChange = options.onStateChange;
    this.onOpenItem = options.onOpenItem;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isHovering(): boolean {
    return this.hovering;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearTimers();
      this.items = [];
      this.activeIndex = 0;
      this.mode = "compact";
      this.hovering = false;
      this.emit();
    }
  }

  getSnapshot(): DynamicIslandSnapshot {
    return {
      items: [...this.items],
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
    this.mode = "expanded";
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

  handleAction(action: DynamicIslandAction): void {
    switch (action.type) {
      case "open": {
        const item = this.items.find((entry) => entry.itemId === action.itemId);
        if (!item) return;
        this.hovering = this.isPointerInside
          ? this.isPointerInside(this.mode)
          : false;
        this.removeItem(action.itemId);
        this.onOpenItem(item);
        return;
      }
      case "dismiss":
        if (this.isPointerInside) {
          this.hovering = this.isPointerInside(this.mode);
        }
        this.removeItem(action.itemId);
        return;
      case "dismiss_all":
        this.clearTimers();
        this.items = [];
        this.activeIndex = 0;
        this.mode = "compact";
        this.hovering = false;
        this.emit();
        return;
      case "set_expanded":
        if (this.items.length === 0) return;
        this.mode = action.expanded ? "expanded" : "compact";
        if (!action.expanded) {
          // Contracting can move the capsule out from under the cursor without
          // firing pointerleave; reconcile against the shrunken surface.
          this.hovering = this.isPointerInside
            ? this.isPointerInside("compact")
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
    }
  }

  clearForSessionReset(): void {
    this.clearTimers();
    this.items = [];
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

  private emit(): void {
    this.onStateChange(this.getSnapshot());
  }
}
