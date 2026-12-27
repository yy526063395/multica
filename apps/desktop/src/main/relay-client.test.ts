import { describe, expect, it } from "vitest";
import { buildRelayQrPayload } from "../shared/relay-types";
import { DesktopRelayClient } from "./relay-client";

describe("DesktopRelayClient", () => {
  it("validates relayUrl and targetApiUrl before connecting", () => {
    const client = new DesktopRelayClient();
    const res1 = client.start({
      relayUrl: "ftp://invalid.local",
      targetApiUrl: "http://localhost:8080",
    });
    expect(res1.state).toBe("error");
    expect(res1.error).toMatch(/relay URL/i);

    const res2 = client.start({
      relayUrl: "http://116.62.37.15:8080",
      targetApiUrl: "not-a-url",
    });
    expect(res2.state).toBe("error");
    expect(res2.error).toMatch(/target API URL/i);
  });

  it("resets status on stop", () => {
    const client = new DesktopRelayClient();
    const stopped = client.stop();
    expect(stopped.state).toBe("disconnected");
    expect(stopped.tunnelId).toBeNull();
    expect(stopped.pairCode).toBeNull();
  });

  it("formats compact QR payload without leaking tokens", () => {
    const qr = buildRelayQrPayload("http://116.62.37.15:8080/", "abc123");
    expect(JSON.parse(qr)).toEqual({
      v: 1,
      relay: "http://116.62.37.15:8080",
      pairCode: "abc123",
    });
  });
});
