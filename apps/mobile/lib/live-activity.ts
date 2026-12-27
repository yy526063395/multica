import { NativeModules, Platform } from "react-native";
import type { Agent, AgentTask } from "@multica/core/types";
import { getInitials } from "@/data/use-actor-name";
import { resolveAttachmentUrl } from "@/lib/attachment-url";

export type LiveActivityNodeStatus =
  | "running"
  | "waiting_local_directory"
  | "dispatched"
  | "queued"
  | "deferred";

export interface LiveActivityPayload {
  workspaceId: string;
  statusKey: LiveActivityNodeStatus;
  statusName: string;
  taskCount: number;
  agentName: string;
  agentInitials: string;
  agentAvatarEmoji: string | null;
  agentAvatarUrl: string | null;
  accentHex: string;
}

interface NativeLiveActivityModule {
  isSupported?: () => Promise<boolean>;
  updateTaskActivity?: (payload: LiveActivityPayload) => Promise<boolean>;
  endTaskActivity?: () => Promise<boolean>;
}

const STATUS_PRIORITY: LiveActivityNodeStatus[] = [
  "running",
  "waiting_local_directory",
  "dispatched",
  "queued",
  "deferred",
];

const STATUS_META: Record<
  LiveActivityNodeStatus,
  { label: string; accentHex: string }
> = {
  running: { label: "进行中", accentHex: "#22C55E" },
  waiting_local_directory: { label: "等待目录", accentHex: "#F59E0B" },
  dispatched: { label: "已派发", accentHex: "#3B82F6" },
  queued: { label: "排队中", accentHex: "#8B5CF6" },
  deferred: { label: "已延后", accentHex: "#6B7280" },
};

function isActiveStatus(status: AgentTask["status"]): status is LiveActivityNodeStatus {
  return STATUS_PRIORITY.includes(status as LiveActivityNodeStatus);
}

export function formatLiveActivityHeadline(statusName: string, taskCount: number): string {
  return `【${statusName}】${taskCount}条任务`;
}

/**
 * Derive the Dynamic Island Live Activity state from active workspace tasks
 * and agent directory. Returns null when no active tasks exist (caller ends
 * the Live Activity).
 */
export function buildLiveActivityPayload(
  workspaceId: string,
  tasks: AgentTask[] | undefined,
  agents: Agent[] | undefined,
  resolveUrl: (raw: string | null | undefined) => string | null = resolveAttachmentUrl,
): LiveActivityPayload | null {
  if (!tasks || tasks.length === 0) return null;

  const grouped = new Map<LiveActivityNodeStatus, AgentTask[]>();
  for (const task of tasks) {
    if (!isActiveStatus(task.status)) continue;
    const list = grouped.get(task.status) ?? [];
    list.push(task);
    grouped.set(task.status, list);
  }

  const chosenStatus = STATUS_PRIORITY.find((s) => (grouped.get(s)?.length ?? 0) > 0);
  if (!chosenStatus) return null;

  const matchingTasks = grouped.get(chosenStatus)!;
  const latestTask = [...matchingTasks].sort((a, b) => {
    const ta = Date.parse(a.started_at ?? a.dispatched_at ?? "") || 0;
    const tb = Date.parse(b.started_at ?? b.dispatched_at ?? "") || 0;
    return tb - ta;
  })[0];

  const agent = agents?.find((a) => a.id === latestTask?.agent_id);
  const agentName = agent?.name ?? "Multica";
  const rawAvatar = agent?.avatar_url ?? null;
  const agentAvatarEmoji = rawAvatar?.startsWith("emoji:")
    ? rawAvatar.slice("emoji:".length).trim() || null
    : null;
  const resolvedAvatarUrl = !agentAvatarEmoji ? resolveUrl(rawAvatar) : null;
  const agentAvatarUrl =
    resolvedAvatarUrl && /^https?:\/\//i.test(resolvedAvatarUrl)
      ? resolvedAvatarUrl
      : null;

  const meta = STATUS_META[chosenStatus];
  return {
    workspaceId,
    statusKey: chosenStatus,
    statusName: meta.label,
    taskCount: matchingTasks.length,
    agentName,
    agentInitials: getInitials(agentName),
    agentAvatarEmoji,
    agentAvatarUrl,
    accentHex: meta.accentHex,
  };
}

function getNativeModule(): NativeLiveActivityModule | null {
  if (Platform.OS !== "ios") return null;
  const mod = NativeModules.MulticaLiveActivity as NativeLiveActivityModule | undefined;
  return mod ?? null;
}

export async function syncLiveActivity(payload: LiveActivityPayload | null): Promise<void> {
  const mod = getNativeModule();
  if (!mod) return;
  try {
    if (!payload) {
      await mod.endTaskActivity?.();
      return;
    }
    await mod.updateTaskActivity?.(payload);
  } catch {
    // Non-fatal: older iOS, disabled Live Activities, or Expo Go builds
    // without the Widget Extension simply skip Dynamic Island updates.
  }
}
