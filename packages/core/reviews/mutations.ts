"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { issueKeys } from "../issues/queries";
import { workspaceKeys } from "../workspace/queries";
import { reviewKeys } from "./queries";
import type {
  ApproveReviewItemRequest,
  CreateReviewEvalCaseRequest,
  CreateReviewWorkflowRequest,
  ResolveReviewFindingRequest,
  RollbackReviewItemRequest,
  SubmitReviewItemRequest,
  UpdateReviewWorkflowRequest,
} from "./types";

export function useCreateReviewWorkflow(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReviewWorkflowRequest) => api.createReviewWorkflow(body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: workspaceKeys.agents(wsId) });
    },
  });
}

export function useUpdateReviewWorkflow(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateReviewWorkflowRequest }) =>
      api.updateReviewWorkflow(id, body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useDuplicateReviewWorkflow(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.duplicateReviewWorkflow(id),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useDeleteReviewWorkflow(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteReviewWorkflow(id),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useStartReviewForIssue(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (issueId: string) => api.startReviewForIssue(issueId),
    onSettled: (_data, _err, issueId) => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issueId) });
    },
  });
}

export function useSubmitReviewItem(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SubmitReviewItemRequest) => api.submitReviewItem(body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    },
  });
}

export function useDispatchReviewItemRound(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api.dispatchReviewItemRound(itemId),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    },
  });
}

export function usePushReviewItemRevision(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api.pushReviewItemRevision(itemId),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    },
  });
}

export function useResolveReviewFinding(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      itemId,
      findingId,
      body,
    }: {
      itemId: string;
      findingId: string;
      body: ResolveReviewFindingRequest;
    }) => api.resolveReviewFinding(itemId, findingId, body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useApproveReviewItem(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, body }: { itemId: string; body: ApproveReviewItemRequest }) =>
      api.approveReviewItem(itemId, body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useShipReviewItem(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api.shipReviewItem(itemId),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useRollbackReviewItem(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ itemId, body }: { itemId: string; body: RollbackReviewItemRequest }) =>
      api.rollbackReviewItem(itemId, body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    },
  });
}

export function useCreateReviewEvalCase(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReviewEvalCaseRequest) => api.createReviewEvalCase(body),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}

export function useRunReviewEvalSuite(wsId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (workflowId: string) => api.runReviewEvalSuite(workflowId),
    onSettled: () => {
      if (!wsId) return;
      void qc.invalidateQueries({ queryKey: reviewKeys.all(wsId) });
    },
  });
}
