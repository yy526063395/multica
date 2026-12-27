// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./api";

// Direct-connect tests use an explicit base URL; QR-only builds may leave it empty.
vi.hoisted(() => {
  process.env.EXPO_PUBLIC_API_URL = "https://api.example.test";
});

// The real store pulls in expo-secure-store; the client only reads the slug
// and id.
const workspace = vi.hoisted(() => ({ slug: null as string | null, id: null as string | null }));
vi.mock("@/data/workspace-store", () => ({
  getCurrentSlug: () => workspace.slug,
  getCurrentWorkspaceId: () => workspace.id,
}));

// The server counts a request against the workspace's rate limit by its id
// (MUL-11336); a per-call slug for another workspace does not carry it along.
describe("QR-only connection", () => {
  afterEach(() => {
    api.setBaseUrl("https://api.example.test");
    api.setRelayToken(null);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("loads without a configured API address", async () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "");
    vi.resetModules();
    const { api: freshApi } = await import("./api");
    expect(freshApi.getBaseUrl()).toBe("");
  });

  it("does not send requests before pairing supplies an API address", async () => {
    api.setBaseUrl("");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.sendCode("localtest@example.com")).rejects.toThrow("请先扫描电脑端二维码");
    await expect(api.uploadFile({ uri: "file:///photo.jpg", name: "photo.jpg", type: "image/jpeg" }))
      .rejects.toThrow("请先扫描电脑端二维码");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the paired tunnel and relay token for login requests", async () => {
    api.setBaseUrl("https://relay.example.test:9443/t/paired-pc/");
    api.setRelayToken("paired-relay-token");
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    await api.sendCode("localtest@example.com");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "https://relay.example.test:9443/t/paired-pc/auth/send-code",
      expect.objectContaining({
        headers: expect.objectContaining({ "X-Relay-Token": "paired-relay-token" }),
      }),
    );
  });
});

describe("workspace headers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    workspace.slug = null;
    workspace.id = null;
  });

  it("sends the current workspace's id with its slug", async () => {
    workspace.slug = "acme";
    workspace.id = "ws-1";
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json([]));
    vi.stubGlobal("fetch", fetchMock);
    await api.listAgents();
    await api.updateNotificationPreferences({}, "other");
    const [current, other] = fetchMock.mock.calls.map((call) => call[1]?.headers as Record<string, string>);
    expect(current).toMatchObject({ "X-Workspace-Slug": "acme", "X-Workspace-ID": "ws-1" });
    expect(other?.["X-Workspace-Slug"]).toBe("other");
    expect(other).not.toHaveProperty("X-Workspace-ID");
  });
});

describe("api.searchIssues", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [true, true],
    ["yes", undefined],
  ])("asks for partial results and reads comments_incomplete %j as %j", async (raw, want) => {
    const fetchMock = vi.fn(async () => Response.json({ issues: [], comments_incomplete: raw }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await api.searchIssues({ q: "bug", allow_partial: true });
    expect(res).toEqual({ issues: [], comments_incomplete: want });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "https://api.example.test/api/issues/search?q=bug&allow_partial=true",
      expect.any(Object),
    );
  });
});

describe("api.listAgents", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [undefined, "/api/agents"],
    [{ includeArchived: false }, "/api/agents"],
    [{ includeArchived: true }, "/api/agents?include_archived=true"],
  ])("with %j requests %s", async (opts, path) => {
    const fetchMock = vi.fn(async () => Response.json([]));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.listAgents(opts)).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`https://api.example.test${path}`, expect.any(Object));
  });
});

// The server leaves guests out of the member list unless the caller declares
// it can render them; useIsGuest reads the caller's own row from that list.
describe("api.listMembers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("advertises the guest capability", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json([]));
    vi.stubGlobal("fetch", fetchMock);
    await api.listMembers("ws-1");
    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers["X-Client-Capabilities"]).toBe("workspace-guests-v1");
  });
});

describe("api.deleteComment", () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // #8296: servers that keep a deleted comment's replies also route
  // /keep-replies; older servers do not, so a keep-replies delete that reaches
  // one fails instead of deleting the replies too.
  it.each([
    [{ keepReplies: true }, "https://api.example.test/api/comments/comment-1/keep-replies"],
    [{ keepReplies: false }, "https://api.example.test/api/comments/comment-1"],
    [undefined, "https://api.example.test/api/comments/comment-1"],
  ])("with %j sends DELETE %s", async (opts, url) => {
    await api.deleteComment("comment-1", opts);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ method: "DELETE" }));
  });
});


describe("api.listIssues requester compatibility", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([false, true])("checks server support before returning Created rows (supported=%s)", async (supported) => {
    const fetchMock = vi.fn(async (_url: string) => Response.json({ issues: [], total: 0, ...(supported ? { created_by_user_id: "me" } : {}) }));
    vi.stubGlobal("fetch", fetchMock);
    await api.listIssues({ created_by_user_id: "me" });
    expect(fetchMock).toHaveBeenCalledTimes(supported ? 1 : 2);
    if (!supported) expect(String(fetchMock.mock.calls[1]?.[0])).toContain("creator_id=me");
  });
});

describe("api.sendChatMessage steering", () => {
  const accepted = {
    message_id: "message-1",
    task_id: "task-1",
    created_at: "2026-11-16T00:00:00Z",
  };

  afterEach(() => vi.unstubAllGlobals());

  // The server decides whether a send can join the running reply; the client
  // only states intent. Default sends ask to steer, the explicit queue does not.
  it.each([
    [undefined, true],
    [{ attachmentIds: ["attachment-1"] }, true],
    [{ queue: false }, true],
    [{ queue: true }, false],
  ])("with %j sends steer=%s", async (opts, steer) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json(accepted, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.sendChatMessage("session-1", "use the new path", opts);

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.steer).toBe(steer);
    expect(body.content).toBe("use the new path");
  });
});
