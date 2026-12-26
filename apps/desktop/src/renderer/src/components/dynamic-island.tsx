import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  X,
} from "@multica/ui/icons";
import {
  UI_EASE_OUT,
  UI_MOTION_DURATION,
} from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { StatusIcon } from "@multica/views/issues/components/status-icon";
import type { IssueStatusIcon } from "@multica/core/types";
import {
  DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  formatDynamicIslandText,
  resolveDynamicIslandStatusAnimation,
  type DynamicIslandAction,
  type DynamicIslandAlertPayload,
  type DynamicIslandAnimationMode,
  type DynamicIslandIssueItem,
  type DynamicIslandReason,
  type DynamicIslandSnapshot,
  type DynamicIslandStatusMeta,
  type DynamicIslandTaskItem,
  type DynamicIslandViewKey,
} from "../../../shared/dynamic-island";

function LiveStatusIcon({
  status,
  meta,
  animation,
  reducedMotion,
  className = "size-3.5",
}: {
  status: string;
  meta?: DynamicIslandStatusMeta;
  animation: DynamicIslandAnimationMode;
  reducedMotion: boolean;
  className?: string;
}) {
  const effectiveAnimation: DynamicIslandAnimationMode = reducedMotion
    ? "none"
    : animation;
  const animationClass =
    effectiveAnimation === "fade"
      ? "dynamic-island-icon-fade"
      : effectiveAnimation === "spin"
        ? "dynamic-island-icon-spin"
        : undefined;

  return (
    <span
      data-live-animation={effectiveAnimation}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        animationClass,
      )}
    >
      <StatusIcon
        status={status}
        category={meta?.category}
        color={meta?.color}
        icon={meta?.icon as IssueStatusIcon | undefined}
        className={className}
      />
    </span>
  );
}

function getIssueCardAccent(
  status: string,
  meta?: DynamicIslandStatusMeta,
): "needs_attention" | "running" | "completed" {
  if (status === "pending_review" || status === "blocked") {
    return "needs_attention";
  }
  if (status === "in_progress" || status === "in_review" || meta?.category === "started") {
    return "running";
  }
  return "completed";
}

function WatchedIssueCard({
  issue,
  meta,
  animation,
  reducedMotion,
  onAction,
}: {
  issue: DynamicIslandIssueItem;
  meta?: DynamicIslandStatusMeta;
  animation: DynamicIslandAnimationMode;
  reducedMotion: boolean;
  onAction: (action: DynamicIslandAction) => void;
}) {
  const { t } = useT("settings");
  const accentKind = getIssueCardAccent(issue.status, meta);
  const badgeClass =
    accentKind === "needs_attention"
      ? "dynamic-island-badge-attention"
      : accentKind === "running"
        ? "dynamic-island-badge-completed"
        : "dynamic-island-pill-done";
  return (
    <article
      role="button"
      tabIndex={0}
      data-card-kind={accentKind}
      data-issue-status={issue.status}
      data-slot="dynamic-island-card"
      onClick={() => onAction({ type: "open_issue", issueId: issue.issueId })}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onAction({ type: "open_issue", issueId: issue.issueId });
        }
      }}
      className="dynamic-island-session-card flex w-full shrink-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
    >
      <span
        aria-hidden="true"
        data-card-kind={accentKind}
        className="dynamic-island-accent-bar"
      />
      <div className="pl-1">
        <LiveStatusIcon
          status={issue.status}
          meta={meta}
          animation={animation}
          reducedMotion={reducedMotion}
          className="size-4"
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "shrink-0 rounded-sm px-1.5 py-0.5 text-caption font-semibold leading-none",
              badgeClass,
            )}
          >
            {meta?.label ?? issue.status}
          </span>
          {issue.identifier && (
            <span className="shrink-0 font-mono text-caption font-semibold text-white">
              {issue.identifier}
            </span>
          )}
        </div>
        <p className="dynamic-island-ink-secondary line-clamp-1 text-caption leading-snug break-words">
          {issue.title}
        </p>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onAction({ type: "dismiss_issue", issueId: issue.issueId });
        }}
        aria-label={t(($) => $.desktop.dynamic_island.actions.dismiss)}
        className="dynamic-island-icon-btn inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
      >
        <X className="size-3" />
      </button>
    </article>
  );
}

type IslandFilter = "all" | "attention" | "running";

function useReasonLabel(reason: DynamicIslandReason): string {
  const { t } = useT("settings");
  return t(($) => $.desktop.dynamic_island.reasons[reason]);
}

function formatElapsed(startedAt: string | undefined, nowMs: number): string | null {
  if (!startedAt) return null;
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h`;
}

function IdleDot({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <span
      className="relative inline-flex size-2.5 shrink-0 items-center justify-center"
      aria-hidden="true"
    >
      <span
        className={cn(
          "dynamic-island-idle-dot size-2 rounded-full",
          !reducedMotion && "dynamic-island-breathe",
        )}
      />
    </span>
  );
}

function AgentIconTile({
  name,
  avatarUrl,
  kind,
  reducedMotion,
}: {
  name?: string;
  avatarUrl?: string;
  kind: "needs_attention" | "completed" | "running";
  reducedMotion: boolean;
}) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const isAttention = kind === "needs_attention";
  const hasImage = Boolean(avatarUrl && !imgError);

  return (
    <span
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg",
        hasImage
          ? "bg-white/5"
          : isAttention
            ? "dynamic-island-badge-attention"
            : kind === "running"
              ? "dynamic-island-badge-completed"
              : "dynamic-island-pill-done",
      )}
    >
      {hasImage ? (
        <img
          src={avatarUrl}
          alt={name || "Agent"}
          onError={() => setImgError(true)}
          className="size-full object-cover"
        />
      ) : (
        <>
          {isAttention && !reducedMotion && (
            <span className="dynamic-island-pulse dynamic-island-badge-attention pointer-events-none absolute inset-0 rounded-lg" />
          )}
          {name ? (
            <Bot className="relative size-4" aria-hidden="true" />
          ) : isAttention ? (
            <AlertCircle className="relative size-4" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="relative size-4" aria-hidden="true" />
          )}
        </>
      )}
    </span>
  );
}

function AlertSessionCard({
  item,
  nowMs,
  reducedMotion,
  onAction,
}: {
  item: DynamicIslandAlertPayload;
  nowMs: number;
  reducedMotion: boolean;
  onAction: (action: DynamicIslandAction) => void;
}) {
  const { t } = useT("settings");
  const reasonLabel = useReasonLabel(item.reason);
  const isAttention = item.kind === "needs_attention";
  const cleanTitle = formatDynamicIslandText(item.title);
  const cleanBody = formatDynamicIslandText(item.body);
  const elapsed = formatElapsed(item.createdAt, nowMs);

  return (
    <article
      data-card-kind={item.kind}
      data-slot="dynamic-island-card"
      onClick={() => onAction({ type: "open", itemId: item.itemId })}
      className="dynamic-island-session-card group flex shrink-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2"
    >
      <span
        aria-hidden="true"
        data-card-kind={item.kind}
        className="dynamic-island-accent-bar"
      />

      {/* Left icon column: handling Agent avatar (CodeIsland 2-column layout) */}
      <div className="pl-1">
        <AgentIconTile
          name={item.actorName}
          avatarUrl={item.actorAvatarUrl}
          kind={item.kind}
          reducedMotion={reducedMotion}
        />
      </div>

      {/* Right compact 2-row content column */}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {/* Row 1: status pill + title + identifier + right elapsed/dismiss */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "shrink-0 rounded-sm px-1.5 py-0.5 text-caption font-semibold leading-none",
                isAttention
                  ? "dynamic-island-badge-attention"
                  : "dynamic-island-pill-done",
              )}
            >
              {t(($) => $.desktop.dynamic_island.kind[item.kind])}
            </span>
            <span className="min-w-0 truncate text-label font-semibold text-white">
              {cleanTitle}
            </span>
            {item.issueIdentifier && (
              <span className="dynamic-island-ink-secondary shrink-0 font-mono text-caption">
                {item.issueIdentifier}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {elapsed && (
              <span className="dynamic-island-chip inline-flex items-center rounded-sm px-1.5 py-0.5 font-mono text-caption tabular-nums leading-none">
                {elapsed}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onAction({ type: "dismiss", itemId: item.itemId });
              }}
              aria-label={t(($) => $.desktop.dynamic_island.actions.dismiss)}
              className="dynamic-island-icon-btn inline-flex size-5 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
            >
              <X className="size-3" />
            </button>
          </div>
        </div>

        {/* Row 2: single-line message/reason + compact action button */}
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-caption leading-snug",
              isAttention
                ? "dynamic-island-attention-hint"
                : "dynamic-island-ink-secondary",
            )}
          >
            {cleanBody.length > 0 ? cleanBody : reasonLabel}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAction({ type: "open", itemId: item.itemId });
            }}
            className={cn(
              "shrink-0 cursor-pointer rounded-sm px-1.5 py-0.5 text-caption font-semibold leading-none outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80",
              isAttention
                ? "dynamic-island-badge-attention hover:opacity-90"
                : "dynamic-island-pill-done hover:opacity-90",
            )}
          >
            {isAttention
              ? t(($) => $.desktop.dynamic_island.actions.open_attention)
              : t(($) => $.desktop.dynamic_island.actions.open_completed)}
          </button>
        </div>
      </div>
    </article>
  );
}

function RunningTaskCard({
  task,
  nowMs,
  reducedMotion,
  onAction,
}: {
  task: DynamicIslandTaskItem;
  nowMs: number;
  reducedMotion: boolean;
  onAction: (action: DynamicIslandAction) => void;
}) {
  const { t } = useT("settings");
  const elapsed = formatElapsed(task.startedAt, nowMs);
  const cleanTitle = formatDynamicIslandText(task.title);

  return (
    <button
      type="button"
      data-card-kind="running"
      data-slot="dynamic-island-card"
      onClick={() => onAction({ type: "open_task", taskId: task.taskId })}
      className="dynamic-island-session-card flex w-full shrink-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
    >
      <span
        aria-hidden="true"
        data-card-kind="running"
        className="dynamic-island-accent-bar"
      />

      {/* Left status icon column: handling Agent avatar */}
      <div className="pl-1">
        <AgentIconTile
          name={task.agentName}
          avatarUrl={task.agentAvatarUrl}
          kind="running"
          reducedMotion={reducedMotion}
        />
      </div>

      {/* Right compact 2-row content column */}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {/* Row 1: green pill + bold identifier/workspace + elapsed */}
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="dynamic-island-badge-completed shrink-0 rounded-sm px-1.5 py-0.5 text-caption font-semibold leading-none">
              {t(($) => $.desktop.dynamic_island.kind.running)}
            </span>
            <span className="shrink-0 font-mono text-caption font-semibold text-white">
              {task.identifier ?? task.workspaceSlug}
            </span>
            {task.identifier && (
              <span className="dynamic-island-ink-secondary min-w-0 truncate font-mono text-caption">
                {task.workspaceSlug}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {elapsed && (
              <span className="dynamic-island-chip inline-flex items-center rounded-sm px-1.5 py-0.5 font-mono text-caption tabular-nums leading-none">
                {elapsed}
              </span>
            )}
          </div>
        </div>

        {/* Row 2: single-line title + compact inline agent badge */}
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="dynamic-island-ink-secondary min-w-0 flex-1 truncate text-caption leading-snug">
            {cleanTitle}
          </span>
          <span className="dynamic-island-badge-completed inline-flex max-w-[140px] shrink-0 items-center truncate rounded-sm px-1.5 py-0.5 font-mono text-caption font-semibold leading-none">
            {`▸ ${task.agentName}`}
          </span>
        </div>
      </div>
    </button>
  );
}

export interface DynamicIslandViewProps {
  snapshot: DynamicIslandSnapshot;
  onAction: (action: DynamicIslandAction) => void;
}

/**
 * CodeIsland-inspired Desktop Dynamic Island.
 *
 * Pure #000000 bezel-fused notch anchored at y=0 with concave ears,
 * crisp 2-column session cards with flat vertical accent bars, segmented
 * filter pills, and click-anywhere top bar expand/collapse.
 */
export function DynamicIslandView({
  snapshot,
  onAction,
}: DynamicIslandViewProps) {
  const { t } = useT("settings");
  const reducedMotion = useReducedMotion();
  const sectionRef = useRef<HTMLElement | null>(null);
  const hoveringRef = useRef<boolean | null>(false);
  const [hovered, setHovered] = useState(false);
  const [filter, setFilter] = useState<IslandFilter>("all");
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeTasks = useMemo(
    () => snapshot.activeTasks ?? [],
    [snapshot.activeTasks],
  );
  const attentionItems = useMemo(
    () => snapshot.items.filter((item) => item.kind === "needs_attention"),
    [snapshot.items],
  );
  const completedItems = useMemo(
    () => snapshot.items.filter((item) => item.kind === "completed"),
    [snapshot.items],
  );
  const watchedViews = useMemo<DynamicIslandViewKey[]>(
    () =>
      snapshot.watchedViews !== undefined
        ? snapshot.watchedViews
        : [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
    [snapshot.watchedViews],
  );
  // Expanded list displays tasks across all statuses (deduplicated against live
  // alerts and running tasks), while `watchedViews` controls only the compact pill.
  const allIssues = useMemo(() => {
    const seenIdentifiers = new Set<string>();
    const seenIssueKeys = new Set<string>();
    for (const item of snapshot.items) {
      if (item.issueIdentifier) seenIdentifiers.add(item.issueIdentifier);
      seenIssueKeys.add(item.issueKey);
    }
    for (const task of activeTasks) {
      if (task.identifier) seenIdentifiers.add(task.identifier);
    }
    return (snapshot.watchedIssues ?? []).filter(
      (issue) =>
        !seenIssueKeys.has(issue.issueId) &&
        (!issue.identifier || !seenIdentifiers.has(issue.identifier)),
    );
  }, [snapshot.watchedIssues, snapshot.items, activeTasks]);

  const isExpanded = snapshot.mode === "expanded";
  const hasAnyContent =
    snapshot.items.length > 0 || activeTasks.length > 0 || allIssues.length > 0;
  const primaryAlert =
    attentionItems[0] ?? snapshot.items[snapshot.activeIndex] ?? snapshot.items[0];
  const primaryTask = activeTasks[0];

  const visualKind: "idle" | "needs_attention" | "running" | "completed" =
    attentionItems.length > 0
      ? "needs_attention"
      : activeTasks.length > 0
        ? "running"
        : completedItems.length > 0
          ? "completed"
          : "idle";

  // Refresh elapsed task timers every second while expanded.
  useEffect(() => {
    if (!isExpanded || !hasAnyContent) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [isExpanded, hasAnyContent]);

  const syncHover = useCallback(
    (nextHovering: boolean) => {
      if (hoveringRef.current === nextHovering) return;
      hoveringRef.current = nextHovering;
      setHovered(nextHovering);
      onAction({ type: "set_hover", hovering: nextHovering });
    },
    [onAction],
  );

  const toggleExpanded = useCallback(() => {
    const nextExpanded = !isExpanded;
    if (!nextExpanded) {
      hoveringRef.current = null;
      setHovered(false);
    }
    onAction({ type: "set_expanded", expanded: nextExpanded });
  }, [isExpanded, onAction]);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof el.matches !== "function") return;
    const reconcile = () => {
      try {
        const currentlyHovered = el.matches(":hover");
        if (hoveringRef.current !== currentlyHovered) {
          hoveringRef.current = currentlyHovered;
          setHovered(currentlyHovered);
          onAction({ type: "set_hover", hovering: currentlyHovered });
        }
      } catch {
        // Ignore environments without :hover selector support.
      }
    };
    reconcile();
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
    ) {
      const raf = window.requestAnimationFrame(reconcile);
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [snapshot.mode, hasAnyContent, primaryAlert?.itemId, primaryTask?.taskId, onAction]);

  const visibleAlerts = useMemo(() => {
    if (filter === "running") return [];
    if (filter === "attention") return attentionItems;
    return snapshot.items;
  }, [filter, attentionItems, snapshot.items]);

  const visibleTasks = useMemo(() => {
    if (filter === "attention") return [];
    return activeTasks;
  }, [filter, activeTasks]);

  const visibleIssues = useMemo(() => {
    if (filter === "all") return allIssues;
    if (filter === "attention") {
      return allIssues.filter(
        (issue) =>
          issue.status === "pending_review" ||
          issue.status === "in_review" ||
          issue.status === "blocked",
      );
    }
    return allIssues.filter((issue) => issue.status === "in_progress");
  }, [filter, allIssues]);

  const shellTransition = reducedMotion
    ? { duration: 0 }
    : { duration: UI_MOTION_DURATION.standard, ease: UI_EASE_OUT };
  const contentTransition = reducedMotion
    ? { duration: 0 }
    : { duration: UI_MOTION_DURATION.fast, ease: UI_EASE_OUT };

  const getStatusAnimation = (statusKey: string): DynamicIslandAnimationMode =>
    resolveDynamicIslandStatusAnimation(
      statusKey,
      snapshot.statusAnimations,
      snapshot.animation,
    );
  const viewCounts = snapshot.viewCounts ?? {};
  const hasViewCounts = Object.keys(viewCounts).length > 0;

  const statusMetaMap = useMemo(() => {
    const map = new Map<string, DynamicIslandStatusMeta>();
    for (const meta of snapshot.statusCatalog ?? []) {
      map.set(meta.key, meta);
    }
    return map;
  }, [snapshot.statusCatalog]);

  const getCompactCount = (statusKey: DynamicIslandViewKey): number => {
    if (hasViewCounts) {
      return viewCounts[statusKey] ?? 0;
    }
    if (statusKey === "in_progress" || statusKey === "working") {
      return activeTasks.length;
    }
    if (statusKey === "done" || statusKey === "completed") {
      return completedItems.length;
    }
    if (statusKey === "pending_review") {
      return attentionItems.filter((i) => i.reason === "pending_review").length;
    }
    return 0;
  };

  const nonZeroWatchedStatuses = watchedViews
    .map((key) => ({ key, count: getCompactCount(key) }))
    .filter((entry) => entry.count > 0);

  const compactPillWidth =
    nonZeroWatchedStatuses.length === 0
      ? hovered
        ? 180
        : 160
      : Math.min(472, Math.max(120, 62 + nonZeroWatchedStatuses.length * 46));

  const targetWidth = isExpanded ? 472 : compactPillWidth;

  return (
    <div className="flex h-full w-full items-start justify-center px-6 pt-0 pb-6 select-none">
      <motion.section
        ref={sectionRef}
        role="region"
        aria-live="polite"
        aria-label={t(($) => $.desktop.dynamic_island.region_label)}
        data-slot="dynamic-island"
        data-kind={visualKind}
        data-mode={snapshot.mode}
        onPointerEnter={() => syncHover(true)}
        onPointerMove={() => syncHover(true)}
        onPointerLeave={() => syncHover(false)}
        initial={reducedMotion ? false : { opacity: 0, y: -4 }}
        animate={{
          opacity: 1,
          y: 0,
          width: targetWidth,
        }}
        transition={shellTransition}
        className={cn(
          "dynamic-island-surface dark max-w-full origin-top transition-[box-shadow] duration-150 ease-ui-out motion-reduce:transition-none",
          isExpanded
            ? "flex max-h-96 flex-col rounded-b-3xl"
            : "rounded-b-2xl",
        )}
      >
        <span
          aria-hidden="true"
          className="dynamic-island-ear dynamic-island-ear-left"
        />
        <span
          aria-hidden="true"
          className="dynamic-island-ear dynamic-island-ear-right"
        />
        <div
          className={cn(
            "min-h-0 flex-1 overflow-hidden",
            isExpanded
              ? "flex flex-col rounded-b-3xl px-4 pt-2 pb-3"
              : "rounded-b-2xl",
          )}
        >
          {isExpanded ? (
            <motion.div
              key="expanded-shell"
              initial={reducedMotion ? false : { opacity: 0, y: -2 }}
              animate={{ opacity: 1, y: 0 }}
              transition={contentTransition}
              className="flex min-h-0 flex-1 flex-col gap-2"
            >
              {/* Top bezel header row — click anywhere to collapse */}
              <div
                data-slot="dynamic-island-header"
                role="button"
                tabIndex={0}
                aria-label={t(($) => $.desktop.dynamic_island.actions.collapse)}
                onClick={toggleExpanded}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleExpanded();
                  }
                }}
                className="dynamic-island-divider flex shrink-0 cursor-pointer items-center justify-between gap-2 pb-2 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <IdleDot reducedMotion={reducedMotion} />
                  {hasAnyContent ? (
                    <div
                      className="dynamic-island-filter-group flex items-center gap-1 rounded-sm p-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(["all", "attention", "running"] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          data-active={filter === tab}
                          onClick={(e) => {
                            e.stopPropagation();
                            setFilter(tab);
                          }}
                          className="dynamic-island-filter-pill inline-flex h-5 cursor-pointer items-center rounded-sm px-2 font-mono text-caption font-medium transition-colors duration-100 ease-ui-out motion-reduce:transition-none outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                        >
                          {t(($) => $.desktop.dynamic_island.filters[tab])}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-caption font-semibold text-white">
                        Multica
                      </span>
                      <span className="dynamic-island-ink-secondary truncate text-caption">
                        {t(($) => $.desktop.dynamic_island.idle.status)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {hasAnyContent && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAction({ type: "focus_main" });
                      }}
                      aria-label={t(($) => $.desktop.dynamic_island.actions.open_app)}
                      className="dynamic-island-header-btn inline-flex size-6 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                    >
                      <ExternalLink className="size-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpanded();
                    }}
                    aria-label={t(($) => $.desktop.dynamic_island.actions.collapse)}
                    className="dynamic-island-header-btn inline-flex size-6 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                  >
                    <ChevronUp className="size-3" />
                  </button>
                  {snapshot.items.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAction({ type: "dismiss_all" });
                      }}
                      aria-label={t(($) => $.desktop.dynamic_island.actions.dismiss_all)}
                      className="dynamic-island-header-btn-danger inline-flex size-6 cursor-pointer items-center justify-center rounded-full outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable CodeIsland session card stack */}
              {hasAnyContent ? (
                <div className="dynamic-island-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
                  {visibleAlerts.map((item) => (
                    <AlertSessionCard
                      key={item.itemId}
                      item={item}
                      nowMs={nowMs}
                      reducedMotion={reducedMotion}
                      onAction={onAction}
                    />
                  ))}
                  {visibleTasks.map((task) => (
                    <RunningTaskCard
                      key={task.taskId}
                      task={task}
                      nowMs={nowMs}
                      reducedMotion={reducedMotion}
                      onAction={onAction}
                    />
                  ))}
                  {visibleIssues.map((issue) => (
                    <WatchedIssueCard
                      key={issue.issueId}
                      issue={issue}
                      meta={statusMetaMap.get(issue.status)}
                      animation={getStatusAnimation(issue.status)}
                      reducedMotion={reducedMotion}
                      onAction={onAction}
                    />
                  ))}
                </div>
              ) : (
                <div className="dynamic-island-inner-card flex flex-col gap-1 rounded-xl px-3 py-3">
                  <h2 className="text-body font-semibold leading-snug break-words text-white">
                    {t(($) => $.desktop.dynamic_island.idle.title)}
                  </h2>
                  <p className="dynamic-island-ink-secondary text-caption leading-relaxed break-words">
                    {t(($) => $.desktop.dynamic_island.idle.description)}
                  </p>
                </div>
              )}

              {/* Footer mono status strip */}
              <div className="dynamic-island-footer flex shrink-0 items-center justify-between gap-2 pt-2">
                <div className="dynamic-island-ink-muted flex min-w-0 items-center gap-2 font-mono text-caption tabular-nums">
                  <span>Multica</span>
                  {attentionItems.length > 0 && (
                    <span>
                      {`· ${t(($) => $.desktop.dynamic_island.summary.attention_count, {
                        count: attentionItems.length,
                      })}`}
                    </span>
                  )}
                  {activeTasks.length > 0 && (
                    <span>
                      {`· ${t(($) => $.desktop.dynamic_island.summary.running_count, {
                        count: activeTasks.length,
                      })}`}
                    </span>
                  )}
                  {!hasAnyContent && (
                    <span>{`· ${t(($) => $.desktop.dynamic_island.idle.status)}`}</span>
                  )}
                </div>

                {!hasAnyContent && (
                  <button
                    type="button"
                    onClick={() => onAction({ type: "focus_main" })}
                    className="dynamic-island-cta-idle inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-3 text-caption font-semibold outline-none transition-colors duration-100 ease-ui-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                  >
                    <ExternalLink className="size-3" />
                    <span>
                      {t(($) => $.desktop.dynamic_island.actions.open_app)}
                    </span>
                  </button>
                )}
              </div>
            </motion.div>
          ) : nonZeroWatchedStatuses.length === 0 ? (
            <motion.button
              key="idle-compact"
              type="button"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={contentTransition}
              onClick={toggleExpanded}
              aria-label={t(($) => $.desktop.dynamic_island.actions.expand)}
              className="flex h-8 w-full cursor-pointer items-center justify-center gap-2 rounded-b-2xl px-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
            >
              <IdleDot reducedMotion={reducedMotion} />
              <span className="truncate text-caption font-semibold tracking-tight text-white">
                Multica
              </span>
              <span className="dynamic-island-ink-secondary shrink-0 text-caption font-medium">
                {t(($) => $.desktop.dynamic_island.idle.status)}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "dynamic-island-ink-secondary size-3 shrink-0 transition-opacity duration-150 ease-ui-out motion-reduce:transition-none",
                  hovered ? "opacity-100" : "opacity-0",
                )}
              />
            </motion.button>
          ) : (
            <motion.button
              key="compact-status-counts"
              type="button"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={contentTransition}
              onClick={toggleExpanded}
              aria-label={t(($) => $.desktop.dynamic_island.actions.expand)}
              className="flex h-8 w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-b-2xl px-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
            >
              <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                {nonZeroWatchedStatuses.map(({ key: statusKey, count }) => {
                  const meta = statusMetaMap.get(statusKey);
                  return (
                    <span
                      key={statusKey}
                      data-status-pill={statusKey}
                      title={meta ? `${meta.label}: ${count}` : `${statusKey}: ${count}`}
                      className="inline-flex shrink-0 items-center gap-1 font-mono text-caption font-semibold leading-none text-white tabular-nums"
                    >
                      <LiveStatusIcon
                        status={statusKey}
                        meta={meta}
                        animation={getStatusAnimation(statusKey)}
                        reducedMotion={reducedMotion}
                        className="size-3.5"
                      />
                      <span>{count}</span>
                    </span>
                  );
                })}
              </div>
              <ChevronDown
                aria-hidden="true"
                className="dynamic-island-ink-secondary size-3 shrink-0"
              />
            </motion.button>
          )}
        </div>
      </motion.section>
    </div>
  );
}

const EMPTY_SNAPSHOT: DynamicIslandSnapshot = {
  items: [],
  activeTasks: [],
  activeIndex: 0,
  mode: "compact",
};

/** Electron window host for the always-on-top Desktop Dynamic Island. */
export function DynamicIslandWindow() {
  const [snapshot, setSnapshot] = useState<DynamicIslandSnapshot>(EMPTY_SNAPSHOT);

  useEffect(() => {
    const api = window.desktopAPI?.dynamicIsland;
    if (!api) return;
    let mounted = true;
    void api.getState().then((initial) => {
      if (mounted) setSnapshot(initial);
    });
    const unsub = api.onStateChanged((next) => {
      setSnapshot(next);
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const handleAction = useCallback((action: DynamicIslandAction) => {
    window.desktopAPI?.dynamicIsland?.sendAction(action);
  }, []);

  return <DynamicIslandView snapshot={snapshot} onAction={handleAction} />;
}

/**
 * Interactive browser preview surface (?dynamicIslandPreview=1 in dev) so the
 * Dynamic Island can be visually inspected and verified outside Electron.
 */
export function DynamicIslandPreviewWorkbench() {
  const { t } = useT("settings");
  const [snapshot, setSnapshot] = useState<DynamicIslandSnapshot>({
    items: [],
    activeTasks: [
      {
        taskId: "preview-running-1",
        agentName: "全栈工程师",
        title: "优化灵动岛交互与动效",
        identifier: "DION-23",
        workspaceSlug: "dione-dhju",
        path: "/dione-dhju/issues/DION-23",
        provider: "Claude",
        phase: "running",
        startedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      },
    ],
    activeIndex: 0,
    mode: "expanded",
  });
  const [openedId, setOpenedId] = useState<string | null>(null);

  const handleAction = useCallback((action: DynamicIslandAction) => {
    setSnapshot((prev) => {
      switch (action.type) {
        case "open": {
          setOpenedId(action.itemId);
          const remaining = prev.items.filter((i) => i.itemId !== action.itemId);
          return {
            ...prev,
            items: remaining,
            activeIndex: Math.min(prev.activeIndex, Math.max(0, remaining.length - 1)),
          };
        }
        case "open_task":
          setOpenedId(action.taskId);
          return { ...prev, mode: "compact" };
        case "open_issue":
          setOpenedId(action.issueId);
          return { ...prev, mode: "compact" };
        case "dismiss": {
          const remaining = prev.items.filter((i) => i.itemId !== action.itemId);
          return {
            ...prev,
            items: remaining,
            activeIndex: Math.min(prev.activeIndex, Math.max(0, remaining.length - 1)),
          };
        }
        case "dismiss_issue":
          return {
            ...prev,
            watchedIssues: (prev.watchedIssues ?? []).filter(
              (issue) => issue.issueId !== action.issueId,
            ),
          };
        case "dismiss_all":
          return { ...prev, items: [], activeIndex: 0, mode: "compact" };
        case "set_expanded":
          return { ...prev, mode: action.expanded ? "expanded" : "compact" };
        case "select":
          return {
            ...prev,
            activeIndex: Math.max(0, Math.min(action.index, prev.items.length - 1)),
          };
        case "focus_main":
          setOpenedId("focus_main");
          return { ...prev, mode: "compact" };
        case "set_hover":
          return prev;
      }
    });
  }, []);

  const pushSample = useCallback(
    (kind: DynamicIslandAlertPayload["kind"]) => {
      const id = `preview-${kind}-${Date.now()}`;
      const sample: DynamicIslandAlertPayload =
        kind === "needs_attention"
          ? {
              slug: "dione-dhju",
              itemId: id,
              issueKey: id,
              issueIdentifier: "DION-9",
              kind: "needs_attention",
              reason: "question",
              title: t(($) => $.desktop.dynamic_island.title),
              body: t(($) => $.desktop.dynamic_island.reasons.question),
              createdAt: new Date().toISOString(),
            }
          : {
              slug: "dione-dhju",
              itemId: id,
              issueKey: id,
              issueIdentifier: "DION-9",
              kind: "completed",
              reason: "issue_done",
              title: t(($) => $.desktop.dynamic_island.title),
              body: t(($) => $.desktop.dynamic_island.reasons.issue_done),
              createdAt: new Date().toISOString(),
            };
      setOpenedId(null);
      setSnapshot((prev) => ({
        ...prev,
        items: [sample, ...prev.items].slice(0, 8),
        activeIndex: 0,
        mode: "expanded",
      }));
    },
    [t],
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-between bg-background p-6 text-foreground">
      <div className="h-[420px] w-[520px] max-w-full pt-0">
        <DynamicIslandView snapshot={snapshot} onAction={handleAction} />
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-card p-4">
        <button
          type="button"
          onClick={() => pushSample("needs_attention")}
          className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border bg-background px-3 text-label font-medium hover:bg-accent"
        >
          {t(($) => $.desktop.dynamic_island.preview_attention)}
        </button>
        <button
          type="button"
          onClick={() => pushSample("completed")}
          className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border bg-background px-3 text-label font-medium hover:bg-accent"
        >
          {t(($) => $.desktop.dynamic_island.preview_completed)}
        </button>
        {openedId && (
          <span
            data-slot="preview-opened-id"
            className="font-mono text-caption text-muted-foreground"
          >
            {openedId}
          </span>
        )}
      </div>
    </div>
  );
}
