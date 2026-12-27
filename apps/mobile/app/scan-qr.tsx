import { useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { useQueryClient } from "@tanstack/react-query";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { api } from "@/data/api";
import { setToken } from "@/data/secure-storage";
import { invalidateSessionEpoch } from "@/data/session-epoch";
import { useAuthStore } from "@/data/auth-store";
import { useWorkspaceStore } from "@/data/workspace-store";
import {
  getRelayApiBaseUrl,
  parseRelayQrPayload,
  useRelaySpacesStore,
} from "@/data/relay-spaces-store";

const DEFAULT_RELAY_URL = "http://116.62.37.15:8080";

interface ClaimResponse {
  tunnelId: string;
  relayToken: string;
  hostName: string;
  workspaceSlug: string;
  workspaceName: string;
  authToken: string;
}

export default function ScanQrScreen() {
  const qc = useQueryClient();
  const [permission, requestPermission] = useCameraPermissions();
  const [manualMode, setManualMode] = useState(false);
  const [relayInput, setRelayInput] = useState(DEFAULT_RELAY_URL);
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scannedLockRef = useRef(false);

  const claimAndBind = async (relayUrl: string, pairCode: string) => {
    const normalizedRelay = relayUrl.trim().replace(/\/+$/, "");
    const code = pairCode.trim();
    if (!normalizedRelay || !/^https?:\/\//i.test(normalizedRelay)) {
      setError("中继地址必须以 http:// 或 https:// 开头");
      return;
    }
    if (!code) {
      setError("请输入有效的配对码");
      return;
    }

    setClaiming(true);
    setError(null);
    try {
      const res = await fetch(`${normalizedRelay}/pair/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pairCode: code,
          deviceName: "iPhone",
        }),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<ClaimResponse> & {
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.tunnelId || !json.relayToken) {
        throw new Error(json.message || json.error || `配对失败 (${res.status})`);
      }

      const space = await useRelaySpacesStore.getState().bindAndActivateSpace({
        relayUrl: normalizedRelay,
        tunnelId: json.tunnelId,
        relayToken: json.relayToken,
        hostName: json.hostName || "PC",
        workspaceSlug: json.workspaceSlug || "",
        workspaceName: json.workspaceName || json.workspaceSlug || "Remote Space",
        authToken: json.authToken || "",
      });

      invalidateSessionEpoch();
      api.setBaseUrl(getRelayApiBaseUrl(space));
      api.setRelayToken(space.relayToken);
      qc.clear();

      if (space.authToken) {
        await setToken(space.authToken);
        api.setToken(space.authToken);
        try {
          const user = await api.getMe();
          useAuthStore.getState().setUser(user);
        } catch {
          // If the PC token cannot fetch /api/me yet, let the user sign in against this relay space.
          useAuthStore.setState({ user: null });
        }
      } else {
        api.setToken(null);
        useAuthStore.setState({ user: null });
      }

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      if (space.authToken && space.workspaceSlug) {
        await useWorkspaceStore.getState().setCurrentWorkspace("", space.workspaceSlug);
        router.replace(`/${space.workspaceSlug}/inbox`);
      } else if (space.authToken) {
        await useWorkspaceStore.getState().clear();
        router.replace("/select-workspace");
      } else {
        router.replace("/login");
      }
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(err instanceof Error ? err.message : "连接中继服务失败");
      scannedLockRef.current = false;
    } finally {
      setClaiming(false);
    }
  };

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    if (scannedLockRef.current || claiming) return;
    const payload = parseRelayQrPayload(result.data);
    if (!payload) {
      setError("二维码格式无效，请扫描电脑端「远程连接」生成的二维码");
      return;
    }
    scannedLockRef.current = true;
    void Haptics.selectionAsync();
    void claimAndBind(payload.relay, payload.pairCode);
  };

  return (
    <SafeAreaView className="flex-1 bg-background">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Text className="text-base font-semibold text-foreground">
            扫码绑定远程空间
          </Text>
          <Pressable onPress={() => router.back()} className="px-2 py-1">
            <Text className="text-sm text-primary">关闭</Text>
          </Pressable>
        </View>

        {manualMode ? (
          <View className="flex-1 px-6 py-6 gap-4">
            <Text className="text-sm text-muted-foreground">
              输入电脑端「远程连接」弹窗中显示的中继服务地址与配对码：
            </Text>
            <View className="gap-1.5">
              <Text className="text-xs text-muted-foreground">中继服务地址</Text>
              <TextField
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={DEFAULT_RELAY_URL}
                value={relayInput}
                onChangeText={setRelayInput}
              />
            </View>
            <View className="gap-1.5">
              <Text className="text-xs text-muted-foreground">配对码</Text>
              <TextField
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="粘贴一次性配对码"
                value={pairCodeInput}
                onChangeText={setPairCodeInput}
              />
            </View>
            {error ? (
              <Text className="text-sm text-destructive">{error}</Text>
            ) : null}
            <Button
              size="lg"
              disabled={claiming}
              onPress={() => void claimAndBind(relayInput, pairCodeInput)}
            >
              <Text>{claiming ? "正在连接…" : "连接并绑定空间"}</Text>
            </Button>
            <Button
              variant="ghost"
              disabled={claiming}
              onPress={() => {
                setError(null);
                scannedLockRef.current = false;
                setManualMode(false);
              }}
            >
              <Text>返回扫码</Text>
            </Button>
          </View>
        ) : (
          <View className="flex-1">
            {!permission ? (
              <View className="flex-1 items-center justify-center">
                <ActivityIndicator />
              </View>
            ) : !permission.granted ? (
              <View className="flex-1 items-center justify-center px-6 gap-4">
                <Text className="text-base font-semibold text-foreground text-center">
                  需要相机权限以扫描二维码
                </Text>
                <Text className="text-sm text-muted-foreground text-center">
                  用于扫描电脑端「远程连接」生成的空间绑定二维码。
                </Text>
                <Button size="lg" onPress={() => void requestPermission()}>
                  <Text>授权相机</Text>
                </Button>
                <Button variant="outline" onPress={() => setManualMode(true)}>
                  <Text>手动输入配对码</Text>
                </Button>
              </View>
            ) : (
              <View className="flex-1">
                <CameraView
                  style={{ flex: 1 }}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={handleBarcodeScanned}
                />
                <View className="px-6 py-4 bg-background border-t border-border gap-3">
                  {claiming ? (
                    <View className="flex-row items-center justify-center gap-2">
                      <ActivityIndicator />
                      <Text className="text-sm text-foreground">
                        正在通过中继服务绑定空间…
                      </Text>
                    </View>
                  ) : error ? (
                    <Text className="text-sm text-destructive text-center">
                      {error}
                    </Text>
                  ) : (
                    <Text className="text-sm text-muted-foreground text-center">
                      对准电脑端「远程连接」二维码即可自动绑定空间
                    </Text>
                  )}
                  <Button
                    variant="outline"
                    disabled={claiming}
                    onPress={() => {
                      setError(null);
                      setManualMode(true);
                    }}
                  >
                    <Text>无法扫码？手动输入配对码</Text>
                  </Button>
                </View>
              </View>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
