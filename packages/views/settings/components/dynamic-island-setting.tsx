"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
  DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  DYNAMIC_ISLAND_VIEW_KEYS,
  getDynamicIslandPreferences,
  isDynamicIslandSupported,
  previewDynamicIslandAlert,
  resolveDynamicIslandStatusAnimation,
  setDynamicIslandEnabled,
  setDynamicIslandStatusAnimations,
  setDynamicIslandWatchedViews,
  type DynamicIslandAnimationMode,
  type DynamicIslandViewKey,
} from "@multica/core/platform";
import { useWorkspaceId } from "@multica/core/hooks";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { statusCategoryOfKey } from "@multica/core/issues";
import type { BuiltInIssueStatus, IssueStatusCategory, IssueStatusIcon } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Switch } from "@multica/ui/components/ui/switch";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { StatusIcon } from "../../issues/components/status-icon";
import { SegmentedToggle } from "../../common/segmented-toggle";
import { useT } from "../../i18n";
import { SettingsCard, SettingsRow } from "./settings-layout";

interface StatusOption {
  key: string;
  label: string;
  category: IssueStatusCategory;
  color?: string;
  icon?: IssueStatusIcon;
}

/**
 * Desktop-only toggle, workflow-status multi-select, and preview controls for
 * the top-center Dynamic Island. Renders nothing on web or when the desktop
 * preload lacks the bridge.
 */
export function DesktopDynamicIslandSetting() {
  const { t } = useT("settings");
  const { t: tIssues } = useT("issues");
  const wsId = useWorkspaceId();
  const statusCatalog = useIssueStatuses(wsId);
  const [mounted, setMounted] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [watchedViews, setWatchedViews] = useState<DynamicIslandViewKey[]>([
    ...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  ]);
  const [statusAnimations, setStatusAnimations] = useState<
    Record<string, DynamicIslandAnimationMode>
  >({ ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS });
  const [saving, setSaving] = useState(false);

  const statusOptions = useMemo<StatusOption[]>(() => {
    if (statusCatalog.statuses.length > 0) {
      return statusCatalog.statuses.map((s) => ({
        key: s.key,
        label: isBuiltInIssueStatus(s.key)
          ? tIssues(($) => $.status[s.key as BuiltInIssueStatus])
          : s.name || s.key,
        category: s.category,
        color: s.color ?? undefined,
        icon: s.icon ? (s.icon as IssueStatusIcon) : undefined,
      }));
    }
    return DYNAMIC_ISLAND_VIEW_KEYS.map((key) => ({
      key,
      label:
        key === "pending_review"
          ? t(($) => $.desktop.dynamic_island.views.pending_review)
          : tIssues(($) => $.status[key as Exclude<typeof key, "pending_review">]),
      category: statusCategoryOfKey(key),
    }));
  }, [statusCatalog.statuses, t, tIssues]);

  useEffect(() => {
    setMounted(true);
    if (!isDynamicIslandSupported()) return;
    let active = true;
    void getDynamicIslandPreferences()
      .then((prefs) => {
        if (!active) return;
        setEnabled(prefs.enabled);
        setWatchedViews(
          Array.isArray(prefs.watchedViews)
            ? prefs.watchedViews
            : [...DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS],
        );
        setStatusAnimations(
          prefs.statusAnimations ?? {
            ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
          },
        );
      })
      .catch(() => {
        // Keep defaults when IPC cannot be reached.
      });
    return () => {
      active = false;
    };
  }, []);

  const handleToggle = useCallback(
    async (checked: boolean) => {
      setSaving(true);
      try {
        const next = await setDynamicIslandEnabled(checked);
        setEnabled(next.enabled);
        setWatchedViews(next.watchedViews);
        setStatusAnimations(
          next.statusAnimations ?? {
            ...DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
          },
        );
      } catch {
        toast.error(t(($) => $.desktop.dynamic_island.save_failed));
      } finally {
        setSaving(false);
      }
    },
    [t],
  );

  const handleToggleStatus = useCallback(
    async (statusKey: string, checked: boolean) => {
      const nextSet = new Set(watchedViews);
      if (checked) {
        nextSet.add(statusKey);
      } else {
        nextSet.delete(statusKey);
      }
      const order = statusOptions.map((s) => s.key);
      const nextViews = [
        ...order.filter((k) => nextSet.has(k)),
        ...[...nextSet].filter((k) => !order.includes(k)),
      ];
      setWatchedViews(nextViews);
      setSaving(true);
      try {
        const saved = await setDynamicIslandWatchedViews(nextViews);
        setWatchedViews(saved.watchedViews);
      } catch {
        setWatchedViews(watchedViews);
        toast.error(t(($) => $.desktop.dynamic_island.save_failed));
      } finally {
        setSaving(false);
      }
    },
    [watchedViews, statusOptions, t],
  );

  const handleStatusAnimationChange = useCallback(
    async (statusKey: string, nextMode: DynamicIslandAnimationMode) => {
      const currentMode = resolveDynamicIslandStatusAnimation(
        statusKey,
        statusAnimations,
      );
      if (nextMode === currentMode) return;
      const previous = statusAnimations;
      const nextMap: Record<string, DynamicIslandAnimationMode> = {
        ...statusAnimations,
        [statusKey]: nextMode,
      };
      setStatusAnimations(nextMap);
      setSaving(true);
      try {
        const saved = await setDynamicIslandStatusAnimations(nextMap);
        setStatusAnimations(saved.statusAnimations ?? nextMap);
      } catch {
        setStatusAnimations(previous);
        toast.error(t(($) => $.desktop.dynamic_island.save_failed));
      } finally {
        setSaving(false);
      }
    },
    [statusAnimations, t],
  );

  if (!mounted || !isDynamicIslandSupported()) return null;

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard>
        <SettingsRow
          anchor="dynamic_island"
          label={t(($) => $.desktop.dynamic_island.title)}
          description={t(($) => $.desktop.dynamic_island.description)}
        >
          <Switch
            checked={enabled}
            disabled={saving}
            aria-label={t(($) => $.desktop.dynamic_island.title)}
            onCheckedChange={(checked) => void handleToggle(checked)}
          />
        </SettingsRow>
      </SettingsCard>

      {enabled && (
        <SettingsCard>
          <div className="border-b border-border px-4 py-3">
            <p className="text-body font-medium text-foreground">
              {t(($) => $.desktop.dynamic_island.watched_views.title)}
            </p>
            <p className="mt-0.5 text-caption text-muted-foreground">
              {t(($) => $.desktop.dynamic_island.watched_views.description)}
            </p>
          </div>
          <div className="divide-y divide-border">
            {statusOptions.map((status) => {
              const checked = watchedViews.includes(status.key);
              const statusAnimation = resolveDynamicIslandStatusAnimation(
                status.key,
                statusAnimations,
              );
              const checkboxId = `dynamic-island-status-${status.key}`;
              return (
                <div
                  key={status.key}
                  className={cn(
                    "flex items-center justify-between gap-3 px-4 py-2 transition-colors hover:bg-accent/50",
                    saving && "pointer-events-none opacity-60",
                  )}
                >
                  <label
                    htmlFor={checkboxId}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-body text-foreground"
                  >
                    <StatusIcon
                      status={status.key}
                      category={status.category}
                      color={status.color}
                      icon={status.icon}
                      className="size-4"
                    />
                    <span className="truncate">{status.label}</span>
                    <span className="shrink-0 font-mono text-caption text-muted-foreground">
                      {status.key}
                    </span>
                  </label>
                  <div className="flex shrink-0 items-center gap-3">
                    <div
                      role="group"
                      aria-label={`${status.label} ${t(($) => $.desktop.dynamic_island.animation.title)}`}
                    >
                      <SegmentedToggle<DynamicIslandAnimationMode>
                        value={statusAnimation}
                        onChange={(next) =>
                          void handleStatusAnimationChange(status.key, next)
                        }
                        buttonClassName="px-2 py-0.5 text-caption"
                        options={[
                          ["fade", t(($) => $.desktop.dynamic_island.animation.fade)],
                          ["spin", t(($) => $.desktop.dynamic_island.animation.spin)],
                          ["none", t(($) => $.desktop.dynamic_island.animation.none)],
                        ]}
                      />
                    </div>
                    <Checkbox
                      id={checkboxId}
                      checked={checked}
                      disabled={saving}
                      aria-label={status.label}
                      onCheckedChange={(next) =>
                        void handleToggleStatus(status.key, next === true)
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void previewDynamicIslandAlert("needs_attention")}
            >
              {t(($) => $.desktop.dynamic_island.preview_attention)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void previewDynamicIslandAlert("completed")}
            >
              {t(($) => $.desktop.dynamic_island.preview_completed)}
            </Button>
          </div>
        </SettingsCard>
      )}
    </div>
  );
}
