import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (k: string) => storage.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => {
    storage.set(k, v);
  }),
  deleteItemAsync: vi.fn(async (k: string) => {
    storage.delete(k);
  }),
}));

import { buildRelayQrPayload } from "../../desktop/src/shared/relay-types";
import {
  getRelayApiBaseUrl,
  parseRelayQrPayload,
  useRelaySpacesStore,
} from "./relay-spaces-store";

describe("relay-spaces-store", () => {
  beforeEach(() => {
    storage.clear();
    useRelaySpacesStore.setState({
      spaces: [],
      activeSpaceId: null,
      hydrated: false,
    });
  });

  it("parses valid QR payload and rejects invalid strings", () => {
    expect(
      parseRelayQrPayload(
        JSON.stringify({ v: 1, relay: "http://116.62.37.15:8080/", pairCode: "abc" }),
      ),
    ).toEqual({
      v: 1,
      relay: "http://116.62.37.15:8080",
      pairCode: "abc",
    });
    expect(parseRelayQrPayload("not-json")).toBeNull();
    expect(parseRelayQrPayload(JSON.stringify({ relay: "ftp://bad", pairCode: "x" }))).toBeNull();
  });

  it.each(["http://relay.example.test:8080", "https://other-relay.example.test:9443"])(
    "uses the PC QR address without a built-in relay default (%s)",
    async (relayUrl) => {
      const qr = buildRelayQrPayload(`${relayUrl}/`, "one-time-pair-code");
      const parsed = parseRelayQrPayload(qr);
      expect(parsed).toEqual({ v: 1, relay: relayUrl, pairCode: "one-time-pair-code" });
      const space = await useRelaySpacesStore.getState().bindAndActivateSpace({
        relayUrl: parsed!.relay,
        tunnelId: "paired-pc",
        relayToken: "relay-token",
        hostName: "Mac",
        workspaceSlug: "local-space",
        workspaceName: "Local Space",
        authToken: "",
      });
      expect(getRelayApiBaseUrl(space)).toBe(`${relayUrl}/t/paired-pc`);
      useRelaySpacesStore.setState({ spaces: [], activeSpaceId: null, hydrated: false });
      expect((await useRelaySpacesStore.getState().hydrate())?.relayUrl).toBe(relayUrl);
    },
  );

  it("computes relay API base URL cleanly", () => {
    expect(
      getRelayApiBaseUrl({ relayUrl: "http://116.62.37.15:8080///", tunnelId: "t123" }),
    ).toBe("http://116.62.37.15:8080/t/t123");
  });

  it("binds, persists, switches, and removes multiple spaces", async () => {
    const s1 = await useRelaySpacesStore.getState().bindAndActivateSpace({
      relayUrl: "http://116.62.37.15:8080",
      tunnelId: "t1",
      relayToken: "rt1",
      hostName: "PC-1",
      workspaceSlug: "space-a",
      workspaceName: "Space A",
      authToken: "jwt1",
    });
    const s2 = await useRelaySpacesStore.getState().bindAndActivateSpace({
      relayUrl: "http://116.62.37.15:8080",
      tunnelId: "t2",
      relayToken: "rt2",
      hostName: "PC-2",
      workspaceSlug: "space-b",
      workspaceName: "Space B",
      authToken: "jwt2",
    });

    expect(useRelaySpacesStore.getState().spaces).toHaveLength(2);
    expect(useRelaySpacesStore.getState().activeSpaceId).toBe(s2.id);

    await useRelaySpacesStore.getState().activateSpace(s1.id);
    expect(useRelaySpacesStore.getState().getActiveSpace()?.workspaceSlug).toBe("space-a");

    // Re-hydrate from mock SecureStore
    useRelaySpacesStore.setState({ spaces: [], activeSpaceId: null, hydrated: false });
    const hydrated = await useRelaySpacesStore.getState().hydrate();
    expect(hydrated?.id).toBe(s1.id);
    expect(useRelaySpacesStore.getState().spaces).toHaveLength(2);

    const nextActive = await useRelaySpacesStore.getState().removeSpace(s1.id);
    expect(nextActive?.id).toBe(s2.id);
    expect(useRelaySpacesStore.getState().spaces).toHaveLength(1);
  });
});
