import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { useQueryClient } from "@tanstack/react-query";
import { Text } from "@/components/ui/text";
import { TextField } from "@/components/ui/text-field";
import { Button } from "@/components/ui/button";
import { MulticaLogo } from "@/components/brand/multica-logo";
import { api } from "@/data/api";
import { setToken } from "@/data/secure-storage";
import { useAuthStore } from "@/data/auth-store";
import { useWorkspaceStore } from "@/data/workspace-store";
import {
  getRelayApiBaseUrl,
  useRelaySpacesStore,
  type BoundSpace,
} from "@/data/relay-spaces-store";
import { i18n, useT } from "@/lib/i18n";
import { mapAuthError } from "@/lib/auth-error";
import { THEME } from "@/lib/theme";

export default function Login() {
  const { t } = useT("auth");
  const { colorScheme } = useColorScheme();
  const mutedIconColor =
    colorScheme === "dark" ? THEME.dark.mutedForeground : THEME.light.mutedForeground;
  const qc = useQueryClient();
  const sendCode = useAuthStore((s) => s.sendCode);
  const spaces = useRelaySpacesStore((s) => s.spaces);
  const activeSpaceId = useRelaySpacesStore((s) => s.activeSpaceId);
  const canSignIn = Boolean(activeSpaceId || api.getBaseUrl());
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConnectSpace = async (space: BoundSpace) => {
    setSubmitting(true);
    setError(null);
    try {
      await useRelaySpacesStore.getState().activateSpace(space.id);
      api.setBaseUrl(getRelayApiBaseUrl(space));
      api.setRelayToken(space.relayToken);
      qc.clear();
      if (space.authToken) {
        await setToken(space.authToken);
        api.setToken(space.authToken);
        const user = await api.getMe();
        useAuthStore.getState().setUser(user);
        if (space.workspaceSlug) {
          await useWorkspaceStore.getState().setCurrentWorkspace("", space.workspaceSlug);
          router.replace(`/${space.workspaceSlug}/inbox`);
        } else {
          router.replace("/select-workspace");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "连接远程空间失败，请确认电脑端在线");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSpace = (space: BoundSpace) => {
    const label = `${space.workspaceName || space.workspaceSlug} (${space.hostName})`;
    Alert.alert(
      "删除远程空间",
      `确定移除「${label}」的连接记录吗？`,
      [
        { text: "取消", style: "cancel" },
        {
          text: "删除",
          style: "destructive",
          onPress: () => {
            void (async () => {
              const wasActive = useRelaySpacesStore.getState().activeSpaceId === space.id;
              const nextActive = await useRelaySpacesStore.getState().removeSpace(space.id);
              if (wasActive) {
                qc.clear();
                api.setToken(null);
                if (nextActive) {
                  api.setBaseUrl(getRelayApiBaseUrl(nextActive));
                  api.setRelayToken(nextActive.relayToken);
                } else {
                  api.setBaseUrl("");
                  api.setRelayToken(null);
                }
                setError(null);
              }
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            })();
          },
        },
      ],
    );
  };

  const onSubmit = async () => {
    const trimmed = email.trim();
    if (!trimmed) return;
    void Haptics.selectionAsync();
    setSubmitting(true);
    setError(null);
    try {
      await sendCode(trimmed);
      router.push({ pathname: "/verify", params: { email: trimmed } });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(mapAuthError(err, t("login.send_failed"), (key) => i18n.t(`auth:${key}`)));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="flex-1 justify-center px-6 gap-6">
          <View className="items-center gap-3">
            <MulticaLogo size={30} />
            <View className="gap-1 items-center">
              <Text className="text-2xl font-semibold text-foreground">
                {t("login.title")}
              </Text>
              <Text className="text-sm text-muted-foreground text-center">
                {canSignIn
                  ? t("login.subtitle")
                  : "扫描电脑端二维码，自动获取中继地址。支持移动网络，无需同一 WiFi。"}
              </Text>
            </View>
          </View>

          {canSignIn ? (
            <View className="gap-3">
              <TextField
                autoCapitalize="none"
                autoComplete="email"
                autoFocus
                keyboardType="email-address"
                placeholder={t("login.email_placeholder")}
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={onSubmit}
                returnKeyType="send"
                editable={!submitting}
                invalid={!!error}
              />
              <Button
                size="lg"
                disabled={submitting || !email.trim()}
                onPress={onSubmit}
              >
                <Text>{submitting ? t("login.sending") : t("login.send_code")}</Text>
              </Button>
            </View>
          ) : null}
          {error ? (
            <Text className="text-sm text-destructive">{error}</Text>
          ) : null}

          <View className="pt-2 border-t border-border gap-2">
            <Button
              variant={canSignIn ? "outline" : "default"}
              size="lg"
              disabled={submitting}
              onPress={() => router.push("/scan-qr")}
            >
              <Text>扫码连接电脑端（绑定空间）</Text>
            </Button>

            {spaces.length > 0 ? (
              <View className="gap-2 pt-1">
                <Text className="text-xs text-muted-foreground">
                  已绑定的远程空间
                </Text>
                {spaces.map((space) => (
                  <View key={space.id} className="flex-row items-center gap-2">
                    <Button
                      className="flex-1"
                      variant="secondary"
                      disabled={submitting}
                      onPress={() => void handleConnectSpace(space)}
                    >
                      <Text numberOfLines={1}>
                        {space.workspaceName || space.workspaceSlug} ({space.hostName})
                      </Text>
                    </Button>
                    <Pressable
                      disabled={submitting}
                      hitSlop={6}
                      onPress={() => handleDeleteSpace(space)}
                      accessibilityRole="button"
                      accessibilityLabel={`删除 ${space.workspaceName || space.workspaceSlug}`}
                      className="h-10 w-10 items-center justify-center rounded-lg border border-border bg-secondary active:opacity-70"
                    >
                      <Ionicons name="trash-outline" size={18} color={mutedIconColor} />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
