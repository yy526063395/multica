/**
 * Workspace switcher — presented as a formSheet by the parent Stack.
 *
 * Reached from the More popover's WorkspaceCard (collapsed single-row entry).
 * Lists every workspace the user belongs to, current one disabled with a
 * checkmark. Tapping a non-current row triggers an iOS-native `Alert.alert`
 * confirm — only after the user confirms do we dismiss the sheet and
 * `router.replace` to the target slug.
 *
 * Why a confirm step:
 *   The previous flow ("popover → tap row → instant switch") had no friction
 *   against fat-finger taps in the cramped popover, and the user lost their
 *   entire navigation context (tabs, scroll position) with one accidental
 *   tap. iOS Alert is the platform-correct gate.
 *
 * Switching itself stays minimal: `router.dismiss()` to close this sheet,
 * then `router.replace(/${slug}/inbox)`. The downstream WorkspaceRouteLayout
 * handles `setCurrentWorkspace(slug, uuid)` on mount.
 */
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { router } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Workspace } from "@multica/core/types";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { WorkspaceAvatar } from "@/components/workspace/workspace-avatar";
import { api } from "@/data/api";
import { setToken } from "@/data/secure-storage";
import { useAuthStore } from "@/data/auth-store";
import { workspaceListOptions } from "@/data/queries/workspaces";
import { useWorkspaceStore } from "@/data/workspace-store";
import {
  getRelayApiBaseUrl,
  useRelaySpacesStore,
  type BoundSpace,
} from "@/data/relay-spaces-store";
import { useColorScheme } from "@/lib/use-color-scheme";
import { THEME } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export default function SwitchWorkspaceRoute() {
  const qc = useQueryClient();
  const activeSlug = useWorkspaceStore((s) => s.currentWorkspaceSlug);
  const spaces = useRelaySpacesStore((s) => s.spaces);
  const activeSpaceId = useRelaySpacesStore((s) => s.activeSpaceId);
  const { colorScheme } = useColorScheme();
  const theme = THEME[colorScheme];
  const { data, isLoading } = useQuery(workspaceListOptions());
  const { t } = useT("workspace");

  const switchRemoteSpace = async (space: BoundSpace) => {
    if (space.id === activeSpaceId) return;
    await useRelaySpacesStore.getState().activateSpace(space.id);
    api.setBaseUrl(getRelayApiBaseUrl(space));
    api.setRelayToken(space.relayToken);
    if (space.authToken) {
      await setToken(space.authToken);
      api.setToken(space.authToken);
      try {
        const user = await api.getMe();
        useAuthStore.getState().setUser(user);
      } catch {
        // ignore; user will be prompted if 401
      }
    }
    qc.clear();
    router.dismiss();
    if (space.workspaceSlug) {
      await useWorkspaceStore.getState().setCurrentWorkspace("", space.workspaceSlug);
      router.replace(`/${space.workspaceSlug}/inbox`);
    } else {
      router.replace("/select-workspace");
    }
  };

  const confirmRemoveSpace = (space: BoundSpace) => {
    Alert.alert(
      "解绑远程空间",
      `确定移除 ${space.workspaceName || space.workspaceSlug} (${space.hostName}) 吗？`,
      [
        { text: t("common:actions.cancel"), style: "cancel" },
        {
          text: "移除",
          style: "destructive",
          onPress: () => {
            void useRelaySpacesStore.getState().removeSpace(space.id);
          },
        },
      ],
    );
  };

  const onSelect = (ws: Workspace) => {
    if (ws.slug === activeSlug) return;
    Alert.alert(
      t("switch.title"),
      t("switch.message", { name: ws.name }),
      [
        { text: t("common:actions.cancel"), style: "cancel" },
        {
          text: t("switch.confirm"),
          onPress: () => {
            router.dismiss();
            router.replace(`/${ws.slug}/inbox`);
          },
        },
      ],
    );
  };

  return (
    <View className="flex-1">
      <View className="px-4 pt-4 pb-3">
        <Text className="text-base font-semibold text-foreground">
          {t("switch.title")}
        </Text>
      </View>
      {isLoading ? (
        <View className="py-6 items-center">
          <ActivityIndicator />
        </View>
      ) : (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          {(data ?? []).map((ws) => (
            <WorkspaceRow
              key={ws.id}
              workspace={ws}
              active={ws.slug === activeSlug}
              onPress={() => onSelect(ws)}
              iconTint={theme.foreground}
            />
          ))}

          <View className="mt-4 pt-3 border-t border-border px-4 gap-2 pb-6">
            <Text className="text-xs font-medium text-muted-foreground">
              远程连接空间（多空间绑定）
            </Text>
            {spaces.map((space) => {
              const isActive = space.id === activeSpaceId;
              return (
                <View
                  key={space.id}
                  className="flex-row items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5"
                >
                  <Pressable
                    onPress={() => void switchRemoteSpace(space)}
                    className="flex-1"
                  >
                    <Text className="text-sm font-medium text-foreground">
                      {space.workspaceName || space.workspaceSlug}
                      {isActive ? "（当前）" : ""}
                    </Text>
                    <Text className="text-xs text-muted-foreground">
                      {space.hostName} · /{space.workspaceSlug}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => confirmRemoveSpace(space)}
                    className="px-2 py-1"
                  >
                    <Text className="text-xs text-destructive">解绑</Text>
                  </Pressable>
                </View>
              );
            })}
            <Button
              variant="outline"
              onPress={() => {
                router.dismiss();
                router.push("/scan-qr");
              }}
            >
              <Text>+ 扫码绑定新空间</Text>
            </Button>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

function WorkspaceRow({
  workspace,
  active,
  onPress,
  iconTint,
}: {
  workspace: Workspace;
  active: boolean;
  onPress: () => void;
  iconTint: string;
}) {
  const { t } = useT("workspace");
  return (
    <Pressable
      onPress={onPress}
      disabled={active}
      accessibilityLabel={
        active
          ? t("switch.current_a11y", { name: workspace.name })
          : t("switch.switch_a11y", { name: workspace.name })
      }
      className={cn(
        "flex-row items-center gap-3 px-4 py-3 active:bg-secondary",
        active && "opacity-100",
      )}
    >
      <WorkspaceAvatar
        name={workspace.name}
        avatarUrl={workspace.avatar_url}
        size={24}
      />
      <Text
        className={cn(
          "flex-1 text-sm text-foreground",
          active && "font-semibold",
        )}
        numberOfLines={1}
      >
        {workspace.name}
      </Text>
      {active ? (
        <ExpoImage
          source="sf:checkmark"
          tintColor={iconTint}
          style={{ width: 16, height: 16 }}
        />
      ) : null}
    </Pressable>
  );
}
