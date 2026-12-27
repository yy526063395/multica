import { create } from "zustand";
import * as SecureStore from "expo-secure-store";

const SPACES_KEY = "multica_relay_spaces_v1";
const ACTIVE_SPACE_KEY = "multica_relay_active_space_id_v1";

export interface BoundSpace {
  id: string;
  relayUrl: string;
  tunnelId: string;
  relayToken: string;
  hostName: string;
  workspaceSlug: string;
  workspaceName: string;
  authToken: string;
  boundAt: number;
}

export interface RelayQrPayload {
  v: 1;
  relay: string;
  pairCode: string;
}

export function getRelayApiBaseUrl(space: Pick<BoundSpace, "relayUrl" | "tunnelId">): string {
  return `${space.relayUrl.replace(/\/+$/, "")}/t/${space.tunnelId}`;
}

export function parseRelayQrPayload(raw: string): RelayQrPayload | null {
  try {
    const parsed = JSON.parse(raw) as Partial<RelayQrPayload>;
    if (
      parsed &&
      typeof parsed.relay === "string" &&
      /^https?:\/\//i.test(parsed.relay.trim()) &&
      typeof parsed.pairCode === "string" &&
      parsed.pairCode.trim().length > 0
    ) {
      return {
        v: 1,
        relay: parsed.relay.trim().replace(/\/+$/, ""),
        pairCode: parsed.pairCode.trim(),
      };
    }
  } catch {
    // ignore invalid QR data
  }
  return null;
}

interface RelaySpacesState {
  spaces: BoundSpace[];
  activeSpaceId: string | null;
  hydrated: boolean;
  hydrate: () => Promise<BoundSpace | null>;
  bindAndActivateSpace: (space: Omit<BoundSpace, "id" | "boundAt">) => Promise<BoundSpace>;
  activateSpace: (id: string) => Promise<BoundSpace | null>;
  removeSpace: (id: string) => Promise<BoundSpace | null>;
  clearActiveSpace: () => Promise<void>;
  getActiveSpace: () => BoundSpace | null;
}

async function persistSpaces(spaces: BoundSpace[]) {
  await SecureStore.setItemAsync(SPACES_KEY, JSON.stringify(spaces));
}

export const useRelaySpacesStore = create<RelaySpacesState>((set, get) => ({
  spaces: [],
  activeSpaceId: null,
  hydrated: false,

  hydrate: async () => {
    let spaces: BoundSpace[] = [];
    let activeSpaceId: string | null = null;
    try {
      const rawSpaces = await SecureStore.getItemAsync(SPACES_KEY);
      if (rawSpaces) {
        const parsed = JSON.parse(rawSpaces);
        if (Array.isArray(parsed)) {
          spaces = parsed.filter(
            (s): s is BoundSpace =>
              Boolean(s) &&
              typeof s.id === "string" &&
              typeof s.relayUrl === "string" &&
              typeof s.tunnelId === "string" &&
              typeof s.relayToken === "string" &&
              typeof s.workspaceSlug === "string",
          );
        }
      }
      activeSpaceId = await SecureStore.getItemAsync(ACTIVE_SPACE_KEY);
    } catch {
      spaces = [];
      activeSpaceId = null;
    }

    const active = spaces.find((s) => s.id === activeSpaceId) ?? null;
    set({
      spaces,
      activeSpaceId: active ? active.id : null,
      hydrated: true,
    });
    return active;
  },

  bindAndActivateSpace: async (input) => {
    const relayUrl = input.relayUrl.trim().replace(/\/+$/, "");
    const existing = get().spaces.find(
      (s) =>
        s.relayUrl === relayUrl &&
        s.tunnelId === input.tunnelId &&
        s.workspaceSlug === input.workspaceSlug,
    );
    const id = existing?.id ?? `${input.tunnelId}:${input.workspaceSlug}`;
    const space: BoundSpace = {
      ...input,
      relayUrl,
      id,
      boundAt: Date.now(),
    };
    const nextSpaces = [
      space,
      ...get().spaces.filter((s) => s.id !== id),
    ];
    set({ spaces: nextSpaces, activeSpaceId: id, hydrated: true });
    await persistSpaces(nextSpaces);
    await SecureStore.setItemAsync(ACTIVE_SPACE_KEY, id);
    return space;
  },

  activateSpace: async (id) => {
    const target = get().spaces.find((s) => s.id === id) ?? null;
    if (!target) return null;
    set({ activeSpaceId: target.id });
    await SecureStore.setItemAsync(ACTIVE_SPACE_KEY, target.id);
    return target;
  },

  removeSpace: async (id) => {
    const nextSpaces = get().spaces.filter((s) => s.id !== id);
    const wasActive = get().activeSpaceId === id;
    const nextActive = wasActive ? (nextSpaces[0] ?? null) : get().getActiveSpace();
    set({
      spaces: nextSpaces,
      activeSpaceId: nextActive?.id ?? null,
    });
    await persistSpaces(nextSpaces);
    if (nextActive) {
      await SecureStore.setItemAsync(ACTIVE_SPACE_KEY, nextActive.id);
    } else {
      await SecureStore.deleteItemAsync(ACTIVE_SPACE_KEY);
    }
    return nextActive;
  },

  clearActiveSpace: async () => {
    set({ activeSpaceId: null });
    await SecureStore.deleteItemAsync(ACTIVE_SPACE_KEY);
  },

  getActiveSpace: () => {
    const { spaces, activeSpaceId } = get();
    if (!activeSpaceId) return null;
    return spaces.find((s) => s.id === activeSpaceId) ?? null;
  },
}));
