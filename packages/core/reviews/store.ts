"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  createWorkspaceAwareStorage,
  registerForWorkspaceRehydration,
} from "../platform/workspace-storage";
import { defaultStorage } from "../platform/storage";

/**
 * Client-only UI preference store for Reviews.
 * Server state (workflows, items, findings, approvals, evals) lives in TanStack
 * Query via `reviewWorkspaceOptions` and synchronizes over WebSocket.
 */
export interface ReviewsUIState {
  activeWorkflowId: string;
  setActiveWorkflowId: (id: string) => void;
}

export const useReviewsStore = create<ReviewsUIState>()(
  persist(
    (set) => ({
      activeWorkflowId: "",
      setActiveWorkflowId: (id) => set({ activeWorkflowId: id }),
    }),
    {
      name: "multica_review_ui_v2",
      storage: createJSONStorage(() =>
        createWorkspaceAwareStorage(defaultStorage),
      ),
      partialize: (state) => ({
        activeWorkflowId: state.activeWorkflowId,
      }),
    },
  ),
);

registerForWorkspaceRehydration(() => useReviewsStore.persist.rehydrate());
