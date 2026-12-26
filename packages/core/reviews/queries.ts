import { queryOptions } from "@tanstack/react-query";
import { api } from "../api";

export const reviewKeys = {
  all: (wsId: string) => ["reviews", wsId] as const,
  workspace: (wsId: string) => [...reviewKeys.all(wsId), "workspace"] as const,
  byIssue: (wsId: string, issueId: string) =>
    [...reviewKeys.all(wsId), "by-issue", issueId] as const,
};

export function reviewWorkspaceOptions(wsId: string) {
  return queryOptions({
    queryKey: reviewKeys.workspace(wsId),
    queryFn: () => api.getReviewWorkspace(),
    enabled: wsId.length > 0,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function issueReviewsOptions(
  wsId: string,
  issueId: string,
  options?: { enabled?: boolean },
) {
  return queryOptions({
    queryKey: reviewKeys.byIssue(wsId, issueId),
    queryFn: () => api.getReviewsByIssue(issueId),
    enabled: (options?.enabled ?? true) && wsId.length > 0 && issueId.length > 0,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });
}
