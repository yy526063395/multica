import { describe, expect, it, vi } from "vitest";
import type { Agent, AgentTask } from "@multica/core/types";

vi.mock("react-native", () => ({
  NativeModules: {},
  Platform: { OS: "ios" },
}));

vi.mock("@/data/use-actor-name", () => ({
  getInitials: (name: string) => name.slice(0, 2).toUpperCase(),
}));

import {
  buildLiveActivityPayload,
  formatLiveActivityHeadline,
} from "./live-activity";

function makeTask(overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    id: "task-1",
    agent_id: "agent-1",
    runtime_id: "rt-1",
    issue_id: "issue-1",
    status: "running",
    priority: 1,
    dispatched_at: "2026-12-27T14:00:00Z",
    started_at: "2026-12-27T14:01:00Z",
    completed_at: null,
    result: null,
    error: null,
    ...overrides,
  } as AgentTask;
}

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "agent-1",
    name: "闲聊智能体",
    avatar_url: "/api/agent-avatars/v1/438.png",
    ...overrides,
  } as Agent;
}

describe("live-activity", () => {
  it("formats the Dynamic Island headline with node status and task count", () => {
    expect(formatLiveActivityHeadline("进行中", 3)).toBe("【进行中】3条任务");
    expect(formatLiveActivityHeadline("排队中", 1)).toBe("【排队中】1条任务");
  });

  it("returns null when there are only terminal or no tasks", () => {
    expect(buildLiveActivityPayload("ws-1", [], [makeAgent()])).toBeNull();
    expect(
      buildLiveActivityPayload(
        "ws-1",
        [makeTask({ status: "completed" }), makeTask({ id: "t2", status: "cancelled" })],
        [makeAgent()],
      ),
    ).toBeNull();
  });

  it("picks the highest-priority active status and matches the agent icon URL", () => {
    const payload = buildLiveActivityPayload(
      "ws-1",
      [
        makeTask({ id: "t1", status: "queued" }),
        makeTask({ id: "t2", status: "running", agent_id: "agent-1" }),
        makeTask({ id: "t3", status: "running", agent_id: "agent-2", started_at: "2026-12-27T14:05:00Z" }),
      ],
      [
        makeAgent({ id: "agent-1", name: "Agent One", avatar_url: "/api/agent-avatars/v1/1.png" }),
        makeAgent({ id: "agent-2", name: "闲聊智能体", avatar_url: "/api/agent-avatars/v1/438.png" }),
      ],
      (raw) => `https://relay.example.test/t/tun${raw}?relay_token=tok`,
    );

    expect(payload).toMatchObject({
      workspaceId: "ws-1",
      statusKey: "running",
      statusName: "进行中",
      taskCount: 2,
      agentName: "闲聊智能体",
      agentAvatarEmoji: null,
      agentAvatarUrl: "https://relay.example.test/t/tun/api/agent-avatars/v1/438.png?relay_token=tok",
    });
  });

  it("extracts emoji avatars without requesting a remote image", () => {
    const payload = buildLiveActivityPayload(
      "ws-1",
      [makeTask({ status: "queued" })],
      [makeAgent({ avatar_url: "emoji:🤖" })],
    );

    expect(payload).toMatchObject({
      statusName: "排队中",
      taskCount: 1,
      agentAvatarEmoji: "🤖",
      agentAvatarUrl: null,
    });
  });
});
