import {
  DesktopDynamicIslandSetting,
  SettingsTab,
} from "@multica/views/settings";
import { useT } from "@multica/views/i18n";

export function DynamicIslandSettingsTab() {
  const { t } = useT("settings");
  return (
    <SettingsTab
      title={t(($) => $.desktop.tabs.dynamic_island)}
      scope="device"
      showScopeBadge
    >
      <DesktopDynamicIslandSetting />
    </SettingsTab>
  );
}
