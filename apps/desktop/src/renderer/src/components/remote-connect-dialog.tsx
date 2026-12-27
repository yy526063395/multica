import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { useCurrentWorkspace } from "@multica/core/paths";
import {
  buildRelayQrPayload,
  DEFAULT_RELAY_URL,
  type RelayStatus,
} from "../../../shared/relay-types";

const INITIAL_STATUS: RelayStatus = {
  state: "disconnected",
  relayUrl: DEFAULT_RELAY_URL,
  targetApiUrl: "",
  tunnelId: null,
  pairCode: null,
  pairExpiresAt: null,
  workspaceSlug: null,
  workspaceName: null,
  lastPairedDevice: null,
  error: null,
};

export function RemoteConnectPanel({
  targetApiUrl,
  active = true,
}: {
  targetApiUrl: string;
  active?: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const [relayUrl, setRelayUrl] = useState(DEFAULT_RELAY_URL);
  const [status, setStatus] = useState<RelayStatus>(INITIAL_STATUS);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const api = window.relayAPI;
    if (!api) return;
    void api.getStatus().then((next) => {
      setStatus(next);
      if (next.relayUrl) setRelayUrl(next.relayUrl);
    });
    return api.onStatusChanged((next) => {
      setStatus(next);
    });
  }, []);

  useEffect(() => {
    if (!active || !status.pairCode || !status.relayUrl) {
      setQrDataUrl(null);
      return;
    }
    const payload = buildRelayQrPayload(status.relayUrl, status.pairCode);
    let cancelled = false;
    void QRCode.toDataURL(payload, { width: 220, margin: 2 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [active, status.pairCode, status.relayUrl]);

  const getCurrentAuthToken = () => {
    try {
      return window.localStorage.getItem("multica_token") ?? undefined;
    } catch {
      return undefined;
    }
  };

  const handleStart = async () => {
    if (!window.relayAPI) return;
    const next = await window.relayAPI.start({
      relayUrl: relayUrl.trim(),
      targetApiUrl,
      workspaceSlug: workspace?.slug,
      workspaceName: workspace?.name,
      authToken: getCurrentAuthToken(),
    });
    setStatus(next);
  };

  const handleStop = async () => {
    if (!window.relayAPI) return;
    const next = await window.relayAPI.stop();
    setStatus(next);
    setQrDataUrl(null);
  };

  const handleRefresh = async () => {
    if (!window.relayAPI) return;
    const next = await window.relayAPI.refreshPair({
      workspaceSlug: workspace?.slug,
      workspaceName: workspace?.name,
      authToken: getCurrentAuthToken(),
    });
    setStatus(next);
  };

  const handleCopyCode = async () => {
    if (!status.pairCode) return;
    try {
      await navigator.clipboard.writeText(status.pairCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const stateLabel =
    status.state === "connected"
      ? "已连接中继"
      : status.state === "connecting"
        ? "正在连接中继…"
        : status.state === "error"
          ? "连接异常"
          : "未连接";

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        通过外网中继服务反向转发请求，PC 无需公网 IP。手机扫码后将绑定当前空间{" "}
        <span className="font-medium text-foreground">
          {workspace?.name ?? workspace?.slug ?? "—"}
        </span>
        。
      </p>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-muted-foreground">
          中继服务地址
        </label>
        <div className="flex gap-2">
          <Input
            value={relayUrl}
            onChange={(e) => setRelayUrl(e.target.value)}
            placeholder={DEFAULT_RELAY_URL}
          />
          {status.state === "connected" || status.state === "connecting" ? (
            <Button variant="outline" onClick={handleStop}>
              断开
            </Button>
          ) : (
            <Button onClick={handleStart}>生成二维码</Button>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">状态：{stateLabel}</span>
        {status.lastPairedDevice ? (
          <span className="text-emerald-600 dark:text-emerald-400">
            最近配对：{status.lastPairedDevice}
          </span>
        ) : null}
      </div>

      {status.error ? (
        <p className="text-xs text-destructive">{status.error}</p>
      ) : null}

      {status.state === "connected" && qrDataUrl ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border bg-background p-4">
          <img
            src={qrDataUrl}
            alt="Remote Connect QR Code"
            className="h-[220px] w-[220px] rounded bg-white p-2"
          />
          <div className="flex w-full items-center justify-between gap-2 text-xs">
            <code className="truncate rounded bg-muted px-2 py-1 font-mono">
              {status.pairCode}
            </code>
            <div className="flex gap-1.5 shrink-0">
              <Button size="sm" variant="outline" onClick={handleCopyCode}>
                {copied ? "已复制" : "复制配对码"}
              </Button>
              <Button size="sm" variant="outline" onClick={handleRefresh}>
                刷新二维码
              </Button>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground text-center">
            配对码为一次性随机码（10 分钟内有效）。手机 App 点击「扫码连接」扫描即可绑定此空间。
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function RemoteConnectDialog({
  open,
  onOpenChange,
  targetApiUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetApiUrl: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>远程连接（手机扫码绑定空间）</DialogTitle>
          <DialogDescription>
            使用手机端扫描二维码，通过外网中继服务安全连接到当前电脑空间。
          </DialogDescription>
        </DialogHeader>
        <RemoteConnectPanel targetApiUrl={targetApiUrl} active={open} />
      </DialogContent>
    </Dialog>
  );
}
