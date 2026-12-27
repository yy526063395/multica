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

  it("replaces an existing connection when re-scanning the same device with a new tunnelId", async () => {
    const first = await useRelaySpacesStore.getState().bindAndActivateSpace({
      relayUrl: "http://116.62.37.15:8080/",
      tunnelId: "t-old",
      relayToken: "rt-old",
      hostName: "kdcatdeMacBook-Air.local",
      workspaceSlug: "11",
      workspaceName: "11",
      authToken: "jwt-old",
    });
    const second = await useRelaySpacesStore.getState().bindAndActivateSpace({
      relayUrl: "http://116.62.37.15:8080",
      tunnelId: "t-new",
      relayToken: "rt-new",
      hostName: "kdcatdeMacBook-Air.local",
      workspaceSlug: "11",
      workspaceName: "11",
      authToken: "jwt-new",
    });

    expect(useRelaySpacesStore.getState().spaces).toHaveLength(1);
    expect(second.id).toBe(first.id);
    expect(second.tunnelId).toBe("t-new");
    expect(second.relayToken).toBe("rt-new");
    expect(useRelaySpacesStore.getState().activeSpaceId).toBe(second.id);
  });

  it("deduplicates legacy duplicate connections on hydrate and keeps the newest", async () => {
    storage.set(
      "multica_relay_spaces_v1",
      JSON.stringify([
        {
          id: "t1:11",
          relayUrl: "http://116.62.37.15:8080",
          tunnelId: "t1",
          relayToken: "rt1",
          hostName: "kdcatdeMacBook-Air.local",
          workspaceSlug: "11",
          workspaceName: "11",
          authToken: "jwt1",
          boundAt: 100,
        },
        {
          id: "t2:11",
          relayUrl: "http://116.62.37.15:8080",
          tunnelId: "t2",
          relayToken: "rt2",
          hostName: "kdcatdeMacBook-Air.local",
          workspaceSlug: "11",
          workspaceName: "11",
          authToken: "jwt2",
          boundAt: 200,
        },
      ]),
    );
    storage.set("multica_relay_active_space_id_v1", "t1:11");

    const active = await useRelaySpacesStore.getState().hydrate();
    expect(useRelaySpacesStore.getState().spaces).toHaveLength(1);
    expect(active?.tunnelId).toBe("t2");
    expect(useRelaySpacesStore.getState().activeSpaceId).toBe("t2:11");
  });
});
