import { useEffect, useMemo, useRef } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  reportDynamicIslandViewCounts,
  type DynamicIslandIssueItem,
  type DynamicIslandStatusMeta,
} from "@multica/core/platform";
import { useWorkspaceId } from "@multica/core/hooks";
import { isBuiltInIssueStatus } from "@multica/core/issue-statuses";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueTableFacetsOptions, sidebarIssuesOptions } from "@multica/core/issues/queries";
import { issueRouteRef, paths, useCurrentWorkspace } from "@multica/core/paths";
import type { BuiltInIssueStatus, IssueTableFacetsRequest } from "@multica/core/types";
import { useT } from "@multica/views/i18n";

const STATUS_FACETS_REQUEST: IssueTableFacetsRequest = {
  query: {
    scope: { kind: "workspace" },
    filters: {},
    sort: { field: "position", direction: "asc" },
  },
  facets: [{ kind: "status" }],
  include_total: false,
};

/**
 * Headless bridge mounted inside DesktopShell that reports live workflow-status
 * counts (from a single status-facet query), localized catalog metadata, and
 * recent issues so the collapsed and expanded Dynamic Island stay in sync.
 */
export function DynamicIslandViewCountsBridge() {
  const wsId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const slug = workspace?.slug ?? "";
  const statusCatalog = useIssueStatuses(wsId);
  const { t: tIssues } = useT("issues");

  const facetsQ = useQuery({
    ...issueTableFacetsOptions(wsId, STATUS_FACETS_REQUEST),
    enabled: Boolean(wsId),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
  });

  const issuesQ = useQuery({
    ...sidebarIssuesOptions(
      wsId,
      "dynamic-island-watched",
      {
        table: {
          scope: { kind: "workspace" },
          filters: {},
          sort: { field: "updated_at", direction: "desc" },
        },
      },
      50,
    ),
    enabled: Boolean(wsId && slug),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
  });

  const payload = useMemo(() => {
    const counts: Record<string, number> = {};
    const statusFacet = facetsQ.data?.facets.find((f) => f.kind === "status");
    if (facetsQ.data) {
      for (const s of statusCatalog.statuses) {
        counts[s.key] = 0;
      }
      if (statusFacet) {
        for (const entry of statusFacet.values) {
          counts[entry.key] = entry.count;
        }
      }
    }
    const statuses: DynamicIslandStatusMeta[] = statusCatalog.statuses.map((s) => ({
      key: s.key,
      label: isBuiltInIssueStatus(s.key)
        ? tIssues(($) => $.status[s.key as BuiltInIssueStatus])
        : s.name || s.key,
      category: s.category,
      ...(s.color ? { color: s.color } : {}),
      ...(s.icon ? { icon: s.icon } : {}),
    }));
    const wsPaths = slug ? paths.workspace(slug) : null;
    const issues: DynamicIslandIssueItem[] =
      wsPaths && issuesQ.data?.issues
        ? issuesQ.data.issues.map((issue) => ({
            issueId: issue.id,
            ...(issue.identifier ? { identifier: issue.identifier } : {}),
            title: issue.title,
            status: issue.status,
            workspaceSlug: slug,
            path: wsPaths.issueDetail(issueRouteRef(issue)),
          }))
        : [];
    return { counts, statuses, issues };
  }, [facetsQ.data, statusCatalog.statuses, issuesQ.data, slug, tIssues]);

  const lastSerializedRef = useRef("");
  useEffect(() => {
    const serialized = JSON.stringify(payload);
    if (serialized === lastSerializedRef.current) return;
    lastSerializedRef.current = serialized;
    reportDynamicIslandViewCounts(payload);
  }, [payload]);

  useEffect(() => {
    return () => {
      lastSerializedRef.current = "";
      reportDynamicIslandViewCounts({ counts: {}, statuses: [], issues: [] });
    };
  }, []);

  return null;
}
