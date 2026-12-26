"use client";

import { useCallback, useEffect, useState } from "react";
import {
  getDynamicIslandPreferences,
  isDynamicIslandSupported,
  previewDynamicIslandAlert,
  setDynamicIslandEnabled,
} from "@multica/core/platform";
import { Button } from "@multica/ui/components/ui/button";
import { Switch } from "@multica/ui/components/ui/switch";
import { toast } from "sonner";
import { useT } from "../../i18n";
import { SettingsCard, SettingsRow } from "./settings-layout";

/**
 * Desktop-only toggle and preview controls for the top-center Dynamic Island
 * reminder. Renders nothing on web or when the desktop preload lacks the bridge.
 */
export function DesktopDynamicIslandSetting() {
  const { t } = useT("settings");
  const [mounted, setMounted] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (!isDynamicIslandSupported()) return;
    let active = true;
    void getDynamicIslandPreferences()
      .then((prefs) => {
        if (active) setEnabled(prefs.enabled);
      })
      .catch(() => {
        // Default to enabled when IPC cannot be reached.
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
      } catch {
        toast.error(t(($) => $.desktop.dynamic_island.save_failed));
      } finally {
        setSaving(false);
      }
    },
    [t],
  );

  if (!mounted || !isDynamicIslandSupported()) return null;

  return (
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
      {enabled && (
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
      )}
    </SettingsCard>
  );
}
