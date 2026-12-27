import { useMemo, type ReactNode } from "react";
import { Smartphone } from "@multica/ui/icons";
import {
  SettingsPage,
  useDesktopDeviceSettingsTabs,
  type DesktopSettingsTabValue,
  type ExtraSettingsTab,
} from "@multica/views/settings";
import { DaemonSettingsTab } from "../components/daemon-settings-tab";
import { DynamicIslandSettingsTab } from "../components/dynamic-island-settings-tab";
import { RemoteConnectPanel } from "../components/remote-connect-dialog";
import { StorageSettingsTab } from "../components/storage-settings-tab";
import { UpdatesSettingsTab } from "../components/updates-settings-tab";

const DESKTOP_TAB_CONTENT: Record<DesktopSettingsTabValue, ReactNode> = {
  "dynamic-island": <DynamicIslandSettingsTab />,
  daemon: <DaemonSettingsTab />,
  storage: <StorageSettingsTab />,
  updates: <UpdatesSettingsTab />,
};

function RemoteConnectSettingsTab() {
  const targetApiUrl = window.desktopAPI?.runtimeConfig?.ok
    ? window.desktopAPI.runtimeConfig.config.apiUrl
    : "";
  return (
    <div className="space-y-4 max-w-xl">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">远程连接</h2>
        <p className="text-sm text-muted-foreground mt-1">
          生成随机二维码供手机端扫码连接，并绑定当前工作空间。
        </p>
      </div>
      <RemoteConnectPanel targetApiUrl={targetApiUrl} active />
    </div>
  );
}

/**
 * Wraps `SettingsPage` and attaches desktop tab panels to the shared device
 * tab metadata so `SettingsPage` and `⌘K` stay in lockstep. Lives in its own
 * module so the route table can load it lazily together with the settings views.
 */
export function DesktopSettingsRoute() {
  const deviceTabs = useDesktopDeviceSettingsTabs();
  const extraDeviceTabs = useMemo<ExtraSettingsTab[]>(
    () => [
      ...deviceTabs.map((tab) => ({
        ...tab,
        content: DESKTOP_TAB_CONTENT[tab.value],
      })),
      {
        value: "remote-connect",
        label: "远程连接",
        icon: Smartphone,
        content: <RemoteConnectSettingsTab />,
      },
    ],
    [deviceTabs],
  );
  return <SettingsPage extraDeviceTabs={extraDeviceTabs} />;
}
