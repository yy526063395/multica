export const DEFAULT_RELAY_URL = "http://116.62.37.15:8080";

export const RELAY_CHANNELS = {
  START: "relay:start",
  STOP: "relay:stop",
  REFRESH_PAIR: "relay:refresh-pair",
  GET_STATUS: "relay:get-status",
  STATUS_CHANGED: "relay:status-changed",
} as const;

export type RelayConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface RelayStartConfig {
  relayUrl: string;
  targetApiUrl: string;
  hostName?: string;
  workspaceSlug?: string;
  workspaceName?: string;
  authToken?: string;
}

export interface RelayRefreshPairConfig {
  workspaceSlug?: string;
  workspaceName?: string;
  authToken?: string;
}

export interface RelayStatus {
  state: RelayConnectionState;
  relayUrl: string;
  targetApiUrl: string;
  tunnelId: string | null;
  pairCode: string | null;
  pairExpiresAt: number | null;
  workspaceSlug: string | null;
  workspaceName: string | null;
  lastPairedDevice: string | null;
  error: string | null;
}

export function buildRelayQrPayload(relayUrl: string, pairCode: string): string {
  const normalized = relayUrl.trim().replace(/\/+$/, "");
  return JSON.stringify({
    v: 1,
    relay: normalized,
    pairCode,
  });
}
