import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  X,
} from "@multica/ui/icons";
import { UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import type {
  DynamicIslandAction,
  DynamicIslandAlertPayload,
  DynamicIslandReason,
  DynamicIslandSnapshot,
} from "../../../shared/dynamic-island";

function useReasonLabel(reason: DynamicIslandReason): string {
  const { t } = useT("settings");
  return t(($) => $.desktop.dynamic_island.reasons[reason]);
}

function StatusGlyph({
  kind,
  reducedMotion,
}: {
  kind: DynamicIslandAlertPayload["kind"];
  reducedMotion: boolean;
}) {
  const isAttention = kind === "needs_attention";
  return (
    <span
      className={cn(
        "relative inline-flex size-6 shrink-0 items-center justify-center rounded-full",
        isAttention
          ? "dynamic-island-badge-attention"
          : "dynamic-island-badge-completed",
      )}
      aria-hidden="true"
    >
      {isAttention && !reducedMotion && (
        <span className="dynamic-island-pulse dynamic-island-badge-attention pointer-events-none absolute inset-0 rounded-full" />
      )}
      {isAttention ? (
        <AlertCircle className="relative size-3.5" />
      ) : (
        <CheckCircle2 className="relative size-3.5" />
      )}
    </span>
  );
}

export interface DynamicIslandViewProps {
  snapshot: DynamicIslandSnapshot;
  onAction: (action: DynamicIslandAction) => void;
}

/**
 * Apple HIG-inspired Desktop Dynamic Island.
 *
 * Renders an obsidian capsule (#0A0A0C) with semantic tinted key-line rim,
 * concentric corner geometry, >= 28px interactive targets, and >= 9.5:1 text
 * contrast across Compact and Expanded presentations.
 */
export function DynamicIslandView({
  snapshot,
  onAction,
}: DynamicIslandViewProps) {
  const { t } = useT("settings");
  const reducedMotion = useReducedMotion();
  const active = snapshot.items[snapshot.activeIndex] ?? snapshot.items[0];
  const reasonLabel = useReasonLabel(active?.reason ?? "action_required");
  const sectionRef = useRef<HTMLElement | null>(null);
  const hoveringRef = useRef(false);

  const syncHover = useCallback(
    (nextHovering: boolean) => {
      if (hoveringRef.current === nextHovering) return;
      hoveringRef.current = nextHovering;
      onAction({ type: "set_hover", hovering: nextHovering });
    },
    [onAction],
  );

  // Reconcile pointer hover state after layout/item transitions (e.g. when
  // expanding compact -> expanded or removing one item from a multi-item queue
  // while the cursor stays inside the capsule without firing pointerenter).
  useEffect(() => {
    if (!active) {
      hoveringRef.current = false;
      return;
    }
    const el = sectionRef.current;
    if (!el || typeof el.matches !== "function") return;
    try {
      const hovered = el.matches(":hover");
      if (hovered !== hoveringRef.current) {
        hoveringRef.current = hovered;
        onAction({ type: "set_hover", hovering: hovered });
      }
    } catch {
      // Ignore environments without :hover selector support.
    }
  }, [snapshot.mode, active, onAction]);

  if (!active) return null;

  const isAttention = active.kind === "needs_attention";
  const total = snapshot.items.length;
  const remaining = Math.max(0, total - 1);
  const transition = reducedMotion
    ? { duration: 0 }
    : { duration: UI_MOTION_DURATION.standard, ease: UI_EASE_OUT };

  return (
    <div className="flex h-full w-full items-start justify-center p-2 select-none">
      <motion.section
        ref={sectionRef}
        role="region"
        aria-live="polite"
        aria-label={t(($) => $.desktop.dynamic_island.region_label)}
        data-slot="dynamic-island"
        data-kind={active.kind}
        data-mode={snapshot.mode}
        onPointerEnter={() => syncHover(true)}
        onPointerMove={() => syncHover(true)}
        onPointerLeave={() => syncHover(false)}
        initial={reducedMotion ? false : { opacity: 0, y: -6, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={transition}
        className={cn(
          "dynamic-island-surface overflow-hidden",
          snapshot.mode === "expanded"
            ? "w-full max-w-99 rounded-3xl p-3"
            : "rounded-full px-2.5 py-1.5",
        )}
      >
        <AnimatePresence mode="wait" initial={false}>
          {snapshot.mode === "compact" ? (
            <motion.div
              key="compact"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0 }}
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : { duration: UI_MOTION_DURATION.fast, ease: UI_EASE_OUT }
              }
              className="flex items-center gap-2"
            >
              <button
                type="button"
                onClick={() =>
                  onAction({ type: "set_expanded", expanded: true })
                }
                aria-label={t(($) => $.desktop.dynamic_island.actions.expand)}
                className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
              >
                <StatusGlyph
                  kind={active.kind}
                  reducedMotion={reducedMotion}
                />
                <span
                  className={cn(
                    "shrink-0 rounded-md px-1.5 py-0.5 text-caption font-semibold leading-none",
                    isAttention
                      ? "dynamic-island-badge-attention"
                      : "dynamic-island-badge-completed",
                  )}
                >
                  {t(($) => $.desktop.dynamic_island.kind[active.kind])}
                </span>
                {active.issueIdentifier && (
                  <span className="dynamic-island-ink-secondary shrink-0 font-mono text-caption font-medium">
                    {active.issueIdentifier}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-label font-medium">
                  {active.title}
                </span>
                {remaining > 0 && (
                  <span className="dynamic-island-subtle-btn inline-flex h-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-caption font-semibold">
                    {`+${remaining}`}
                  </span>
                )}
                <ChevronDown
                  aria-hidden="true"
                  className="dynamic-island-ink-secondary size-3.5 shrink-0"
                />
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="expanded"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0 }}
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : { duration: UI_MOTION_DURATION.fast, ease: UI_EASE_OUT }
              }
              className="flex flex-col gap-2.5"
            >
              {/* Header row: status identity + issue identifier + queue + dismiss */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <StatusGlyph
                    kind={active.kind}
                    reducedMotion={reducedMotion}
                  />
                  <span
                    className={cn(
                      "shrink-0 rounded-md px-2 py-0.5 text-caption font-semibold leading-tight",
                      isAttention
                        ? "dynamic-island-badge-attention"
                        : "dynamic-island-badge-completed",
                    )}
                  >
                    {t(($) => $.desktop.dynamic_island.kind[active.kind])}
                  </span>
                  <span className="dynamic-island-ink-secondary truncate text-caption font-medium">
                    {reasonLabel}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {total > 1 && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          onAction({
                            type: "select",
                            index: (snapshot.activeIndex - 1 + total) % total,
                          })
                        }
                        aria-label={t(
                          ($) => $.desktop.dynamic_island.actions.previous,
                        )}
                        className="dynamic-island-icon-btn inline-flex size-7 cursor-pointer items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                      >
                        <ChevronLeft className="size-3.5" />
                      </button>
                      <span className="dynamic-island-ink-secondary px-1 font-mono text-caption tabular-nums">
                        {`${snapshot.activeIndex + 1} / ${total}`}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onAction({
                            type: "select",
                            index: (snapshot.activeIndex + 1) % total,
                          })
                        }
                        aria-label={t(
                          ($) => $.desktop.dynamic_island.actions.next,
                        )}
                        className="dynamic-island-icon-btn inline-flex size-7 cursor-pointer items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                      >
                        <ChevronRight className="size-3.5" />
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onAction({ type: "dismiss", itemId: active.itemId })
                    }
                    aria-label={t(
                      ($) => $.desktop.dynamic_island.actions.dismiss,
                    )}
                    className="dynamic-island-icon-btn inline-flex size-7 cursor-pointer items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>

              {/* Content row: issue identifier + title + concise excerpt */}
              <div className="flex flex-col gap-0.5 px-0.5">
                <div className="flex items-baseline gap-2">
                  {active.issueIdentifier && (
                    <span className="dynamic-island-ink-secondary shrink-0 font-mono text-caption font-semibold">
                      {active.issueIdentifier}
                    </span>
                  )}
                  <h2 className="min-w-0 flex-1 truncate text-body font-semibold leading-snug">
                    {active.title}
                  </h2>
                </div>
                {active.body.trim().length > 0 && (
                  <p className="dynamic-island-ink-secondary truncate text-caption leading-relaxed">
                    {active.body}
                  </p>
                )}
              </div>

              {/* Action row: single prominent CTA + quiet secondary controls */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onAction({ type: "set_expanded", expanded: false })
                    }
                    className="dynamic-island-subtle-btn inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2.5 text-caption font-medium outline-none transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                  >
                    <ChevronUp className="size-3.5" />
                    <span>
                      {t(($) => $.desktop.dynamic_island.actions.collapse)}
                    </span>
                  </button>
                  {total > 1 && (
                    <button
                      type="button"
                      onClick={() => onAction({ type: "dismiss_all" })}
                      className="dynamic-island-icon-btn inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-caption font-medium outline-none transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80"
                    >
                      {t(($) => $.desktop.dynamic_island.actions.dismiss_all)}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onAction({ type: "open", itemId: active.itemId })
                  }
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center justify-center rounded-md px-3 text-label font-semibold outline-none transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/80",
                    isAttention
                      ? "dynamic-island-cta-attention"
                      : "dynamic-island-cta-completed",
                  )}
                >
                  {isAttention
                    ? t(($) => $.desktop.dynamic_island.actions.open_attention)
                    : t(($) => $.desktop.dynamic_island.actions.open_completed)}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </div>
  );
}

const EMPTY_SNAPSHOT: DynamicIslandSnapshot = {
  items: [],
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
    items: [
      {
        slug: "dione-dhju",
        itemId: "preview-attention-1",
        issueKey: "issue-dion-9",
        issueIdentifier: "DION-9",
        kind: "needs_attention",
        reason: "question",
        title: t(($) => $.desktop.dynamic_island.title),
        body: t(($) => $.desktop.dynamic_island.description),
        createdAt: new Date().toISOString(),
      },
      {
        slug: "dione-dhju",
        itemId: "preview-completed-1",
        issueKey: "issue-dion-8",
        issueIdentifier: "DION-8",
        kind: "completed",
        reason: "issue_done",
        title: t(($) => $.desktop.dynamic_island.reasons.issue_done),
        body: t(($) => $.desktop.dynamic_island.reasons.ready_for_review),
        createdAt: new Date().toISOString(),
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
            items: remaining,
            activeIndex: Math.min(prev.activeIndex, Math.max(0, remaining.length - 1)),
            mode: prev.mode,
          };
        }
        case "dismiss": {
          const remaining = prev.items.filter((i) => i.itemId !== action.itemId);
          return {
            items: remaining,
            activeIndex: Math.min(prev.activeIndex, Math.max(0, remaining.length - 1)),
            mode: prev.mode,
          };
        }
        case "dismiss_all":
          return { items: [], activeIndex: 0, mode: "compact" };
        case "set_expanded":
          return { ...prev, mode: action.expanded ? "expanded" : "compact" };
        case "select":
          return {
            ...prev,
            activeIndex: Math.max(0, Math.min(action.index, prev.items.length - 1)),
          };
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
        items: [sample, ...prev.items].slice(0, 8),
        activeIndex: 0,
        mode: "expanded",
      }));
    },
    [t],
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-between bg-background p-6 text-foreground">
      <div className="w-full max-w-md pt-2">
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
