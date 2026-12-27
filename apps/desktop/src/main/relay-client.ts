import os from "node:os";
import {
  DEFAULT_RELAY_URL,
  type RelayRefreshPairConfig,
  type RelayStartConfig,
  type RelayStatus,
} from "../shared/relay-types";

interface RelayEnvelope {
  type: string;
  tunnelId?: string;
  relayToken?: string;
  pairCode?: string;
  expiresAt?: number;
  hostName?: string;
  workspaceSlug?: string;
  workspaceName?: string;
  authToken?: string;
  deviceName?: string;
  error?: string;
  id?: string;
  method?: string;
  path?: string;
  status?: number;
  headers?: Record<string, string[]>;
  bodyB64?: string;
  wsId?: string;
  isBinary?: boolean;
  data?: string;
  code?: number;
  reason?: string;
}

const SKIP_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "accept-encoding",
  "x-relay-token",
]);

const SKIP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "content-encoding",
]);

/**
 * Maintains an outbound reverse WebSocket tunnel from the desktop app to the
 * public relay server so mobile clients can reach this PC's backend without
 * requiring the PC to have a public IP or open inbound ports.
 */
export class DesktopRelayClient {
  private ws: WebSocket | null = null;
  private localSockets = new Map<string, WebSocket>();
  private config: RelayStartConfig | null = null;
  private relayToken: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private status: RelayStatus = {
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
  private listeners = new Set<(status: RelayStatus) => void>();

  onStatusChanged(listener: (status: RelayStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): RelayStatus {
    return { ...this.status };
  }

  start(config: RelayStartConfig): RelayStatus {
    const relayUrl = config.relayUrl.trim().replace(/\/+$/, "");
    const targetApiUrl = config.targetApiUrl.trim().replace(/\/+$/, "");
    if (!relayUrl || !/^https?:\/\//i.test(relayUrl)) {
      this.updateStatus({
        state: "error",
        relayUrl,
        targetApiUrl,
        error: "Invalid relay URL (must start with http:// or https://)",
      });
      return this.getStatus();
    }
    if (!targetApiUrl || !/^https?:\/\//i.test(targetApiUrl)) {
      this.updateStatus({
        state: "error",
        relayUrl,
        targetApiUrl,
        error: "Invalid target API URL (must start with http:// or https://)",
      });
      return this.getStatus();
    }

    const sameRelay = this.config?.relayUrl === relayUrl;
    this.clearReconnect();
    this.closeCurrentSocket();
    this.closeAllLocalSockets();

    this.stopped = false;
    this.config = {
      ...config,
      relayUrl,
      targetApiUrl,
      hostName: config.hostName?.trim() || os.hostname() || "PC",
    };
    if (!sameRelay) {
      this.relayToken = null;
      this.status.tunnelId = null;
    }

    this.updateStatus({
      state: "connecting",
      relayUrl,
      targetApiUrl,
      workspaceSlug: config.workspaceSlug ?? null,
      workspaceName: config.workspaceName ?? null,
      error: null,
    });
    this.openSocket();
    return this.getStatus();
  }

  stop(): RelayStatus {
    this.stopped = true;
    this.clearReconnect();
    this.closeCurrentSocket();
    this.closeAllLocalSockets();
    this.relayToken = null;
    this.updateStatus({
      state: "disconnected",
      tunnelId: null,
      pairCode: null,
      pairExpiresAt: null,
      error: null,
    });
    return this.getStatus();
  }

  refreshPair(override?: RelayRefreshPairConfig): RelayStatus {
    if (!this.config) return this.getStatus();
    if (override) {
      this.config = {
        ...this.config,
        workspaceSlug: override.workspaceSlug ?? this.config.workspaceSlug,
        workspaceName: override.workspaceName ?? this.config.workspaceName,
        authToken: override.authToken ?? this.config.authToken,
      };
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendJSON({
        type: "refresh_pair",
        workspaceSlug: this.config.workspaceSlug ?? "",
        workspaceName: this.config.workspaceName ?? "",
        authToken: this.config.authToken ?? "",
      });
    } else if (!this.stopped) {
      this.openSocket();
    }
    return this.getStatus();
  }

  private openSocket() {
    if (this.stopped || !this.config) return;
    const wsUrl = `${this.config.relayUrl.replace(/^http/i, "ws")}/pc/connect`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
    } catch (err) {
      this.updateStatus({
        state: "error",
        error: err instanceof Error ? err.message : "Failed to open WebSocket",
      });
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.addEventListener("open", () => {
      if (this.ws !== socket || !this.config) return;
      this.sendJSON({
        type: "register",
        hostName: this.config.hostName ?? "PC",
        workspaceSlug: this.config.workspaceSlug ?? "",
        workspaceName: this.config.workspaceName ?? "",
        authToken: this.config.authToken ?? "",
        tunnelId: this.status.tunnelId ?? undefined,
        relayToken: this.relayToken ?? undefined,
      });
    });

    socket.addEventListener("message", (event) => {
      if (this.ws !== socket) return;
      const raw = typeof event.data === "string" ? event.data : "";
      if (!raw) return;
      let msg: RelayEnvelope;
      try {
        msg = JSON.parse(raw) as RelayEnvelope;
      } catch {
        return;
      }
      this.handleMessage(msg);
    });

    socket.addEventListener("error", () => {
      if (this.ws !== socket) return;
      if (!this.stopped) {
        this.updateStatus({
          state: "error",
          error: "Relay connection error",
        });
      }
    });

    socket.addEventListener("close", () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.closeAllLocalSockets();
      if (!this.stopped) {
        this.updateStatus({
          state: "connecting",
          error: null,
        });
        this.scheduleReconnect();
      }
    });
  }

  private handleMessage(msg: RelayEnvelope) {
    switch (msg.type) {
      case "registered":
        if (msg.relayToken) this.relayToken = msg.relayToken;
        this.updateStatus({
          state: "connected",
          tunnelId: msg.tunnelId ?? this.status.tunnelId,
          pairCode: msg.pairCode ?? null,
          pairExpiresAt: msg.expiresAt ?? null,
          workspaceSlug: msg.workspaceSlug ?? this.status.workspaceSlug,
          workspaceName: msg.workspaceName ?? this.status.workspaceName,
          error: null,
        });
        break;
      case "paired":
        this.updateStatus({
          lastPairedDevice: msg.deviceName ?? "Mobile",
        });
        break;
      case "http_req":
        void this.handleHttpRequest(msg);
        break;
      case "ws_open":
        this.handleWsOpen(msg);
        break;
      case "ws_msg":
        this.handleWsMsg(msg);
        break;
      case "ws_close":
        this.handleWsClose(msg);
        break;
      case "error":
        this.updateStatus({
          state: "error",
          error: msg.error ?? "Relay error",
        });
        break;
    }
  }

  private async handleHttpRequest(msg: RelayEnvelope) {
    if (!msg.id || !this.config) return;
    const reqPath = msg.path && msg.path.startsWith("/") ? msg.path : `/${msg.path ?? ""}`;
    const url = `${this.config.targetApiUrl}${reqPath}`;
    const headers = new Headers();
    for (const [k, vals] of Object.entries(msg.headers ?? {})) {
      if (SKIP_REQUEST_HEADERS.has(k.toLowerCase())) continue;
      for (const v of vals) {
        headers.append(k, v);
      }
    }

    const method = (msg.method || "GET").toUpperCase();
    const canHaveBody = method !== "GET" && method !== "HEAD";
    const body = canHaveBody && msg.bodyB64 ? Buffer.from(msg.bodyB64, "base64") : undefined;

    try {
      const res = await fetch(url, {
        method,
        headers,
        body,
      });
      const buf = Buffer.from(await res.arrayBuffer());
      const resHeaders: Record<string, string[]> = {};
      res.headers.forEach((value, key) => {
        if (SKIP_RESPONSE_HEADERS.has(key.toLowerCase())) return;
        if (!resHeaders[key]) resHeaders[key] = [];
        resHeaders[key].push(value);
      });
      this.sendJSON({
        type: "http_res",
        id: msg.id,
        status: res.status,
        headers: resHeaders,
        bodyB64: buf.length > 0 ? buf.toString("base64") : "",
      });
    } catch (err) {
      const errBody = Buffer.from(
        JSON.stringify({
          error: "local_backend_unreachable",
          message: err instanceof Error ? err.message : "Request failed",
        }),
        "utf8",
      ).toString("base64");
      this.sendJSON({
        type: "http_res",
        id: msg.id,
        status: 502,
        headers: { "Content-Type": ["application/json; charset=utf-8"] },
        bodyB64: errBody,
      });
    }
  }

  private handleWsOpen(msg: RelayEnvelope) {
    if (!msg.wsId || !this.config) return;
    const wsId = msg.wsId;
    const reqPath = msg.path && msg.path.startsWith("/") ? msg.path : `/${msg.path ?? ""}`;
    const targetWsUrl = `${this.config.targetApiUrl.replace(/^http/i, "ws")}${reqPath}`;

    let local: WebSocket;
    try {
      local = new WebSocket(targetWsUrl);
    } catch {
      this.sendJSON({
        type: "ws_close",
        wsId,
        code: 1011,
        reason: "local ws open failed",
      });
      return;
    }

    local.binaryType = "arraybuffer";
    this.localSockets.set(wsId, local);

    local.addEventListener("message", (event) => {
      if (typeof event.data === "string") {
        this.sendJSON({
          type: "ws_msg",
          wsId,
          isBinary: false,
          data: event.data,
        });
      } else if (event.data instanceof ArrayBuffer) {
        this.sendJSON({
          type: "ws_msg",
          wsId,
          isBinary: true,
          data: Buffer.from(event.data).toString("base64"),
        });
      }
    });

    local.addEventListener("close", (event) => {
      this.localSockets.delete(wsId);
      this.sendJSON({
        type: "ws_close",
        wsId,
        code: event.code || 1000,
        reason: event.reason || "",
      });
    });

    local.addEventListener("error", () => {
      this.localSockets.delete(wsId);
      try {
        local.close();
      } catch {
        // ignore
      }
    });
  }

  private handleWsMsg(msg: RelayEnvelope) {
    if (!msg.wsId) return;
    const local = this.localSockets.get(msg.wsId);
    if (!local || local.readyState !== WebSocket.OPEN) return;
    if (msg.isBinary && msg.data) {
      local.send(Buffer.from(msg.data, "base64"));
    } else if (typeof msg.data === "string") {
      local.send(msg.data);
    }
  }

  private handleWsClose(msg: RelayEnvelope) {
    if (!msg.wsId) return;
    const local = this.localSockets.get(msg.wsId);
    if (!local) return;
    this.localSockets.delete(msg.wsId);
    try {
      local.close(msg.code && msg.code >= 1000 && msg.code < 5000 ? msg.code : 1000, msg.reason);
    } catch {
      // ignore
    }
  }

  private sendJSON(payload: RelayEnvelope) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, 3000);
  }

  private clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeCurrentSocket() {
    if (!this.ws) return;
    const s = this.ws;
    this.ws = null;
    try {
      s.close();
    } catch {
      // ignore
    }
  }

  private closeAllLocalSockets() {
    for (const s of this.localSockets.values()) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    this.localSockets.clear();
  }

  private updateStatus(patch: Partial<RelayStatus>) {
    this.status = { ...this.status, ...patch };
    const snapshot = this.getStatus();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
