"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ExternalLink,
  FileCode,
  GitMerge,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  User,
} from "@multica/ui/icons";
import { toast } from "sonner";
import { useIssueRouteRef } from "@multica/core/issues/canonical-id";
import { useWorkspacePaths } from "@multica/core/paths";
import {
  evaluateApprovalGate,
  issueReviewsOptions,
  useApproveReviewItem,
  useDispatchReviewItemRound,
  usePushReviewItemRevision,
  useResolveReviewFinding,
  useRollbackReviewItem,
  useShipReviewItem,
  useStartReviewForIssue,
  type LayerRunResult,
  type ReviewFinding,
  type ReviewFindingResolution,
  type ReviewFindingSeverity,
  type ReviewItem,
  type ReviewLayerId,
} from "@multica/core/reviews";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Switch } from "@multica/ui/components/ui/switch";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { AppLink } from "../../navigation";
import {
  LayerDefenseStrip,
  ReviewStatusBadge,
  RiskBadge,
} from "../../reviews/components/reviews-primitives";

/**
 * Header trigger rendered immediately to the left of the "More actions" (...)
 * button on completed issues. Clicking it creates a review task linked to the
 * issue, moves the issue into "in_review", and dispatches both built-in agents
 * (代码审核专家 & 浏览器功能测试助手) in parallel.
 */
export function IssueHeaderReviewButton({
  wsId,
  issueId,
  prominent = false,
}: {
  wsId: string;
  issueId: string;
  prominent?: boolean;
}) {
  const { t } = useT("issues");
  const startReviewMut = useStartReviewForIssue(wsId);

  const handleStartReview = () => {
    if (startReviewMut.isPending) return;
    void startReviewMut.mutateAsync(issueId).then(
      () => {
        toast.success(t(($) => $.detail.start_review_success));
      },
      () => {
        toast.error(t(($) => $.detail.start_review_error));
      },
    );
  };

  if (prominent) {
    return (
      <Button
        type="button"
        variant="default"
        size="xs"
        disabled={startReviewMut.isPending}
        title={t(($) => $.detail.start_review_tooltip)}
        onClick={handleStartReview}
      >
        {startReviewMut.isPending ? (
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
        ) : (
          <ShieldCheck className="size-3.5" />
        )}
        <span>{t(($) => $.detail.start_review)}</span>
      </Button>
    );
  }

  return (
    <IconButton
      label={t(($) => $.detail.start_review_tooltip)}
      tooltipSide="bottom"
      disabled={startReviewMut.isPending}
      className="text-brand hover:text-brand"
      onClick={handleStartReview}
    >
      {startReviewMut.isPending ? (
        <Loader2 className="animate-spin motion-reduce:animate-none" />
      ) : (
        <ShieldCheck />
      )}
    </IconButton>
  );
}

/**
 * Header toggle button placed in the issue detail top-right action bar.
 * Displays the live review status badge and switches the center pane between
 * issue details/activity and the review progress & round-by-round results view.
 */
export function IssueHeaderReviewProgressButton({
  wsId,
  issueId,
  issueStatus,
  active,
  onToggle,
}: {
  wsId: string;
  issueId: string;
  issueStatus?: string;
  active: boolean;
  onToggle: () => void;
}) {
  const { t } = useT("issues");
  const { data } = useQuery(issueReviewsOptions(wsId, issueId, { enabled: true }));
  const latestItem = data?.items?.[0] ?? null;

  const visible =
    Boolean(latestItem) ||
    issueStatus === "pending_review" ||
    issueStatus === "in_review";

  if (!visible) return null;

  const isRunning = latestItem?.layerResults.some((lr) => lr.status === "running") ?? false;
  const isBlocked = latestItem?.status === "blocked";
  const isReady = latestItem?.status === "ready" || latestItem?.status === "shipped";

  return (
    <Button
      type="button"
      variant={active ? "secondary" : "outline"}
      size="xs"
      aria-pressed={active}
      data-testid="issue-header-review-progress-btn"
      onClick={onToggle}
      className={cn(
        "h-7 gap-1.5 px-2.5 text-caption font-medium transition-colors",
        active && "border-brand bg-brand/10 text-foreground",
      )}
    >
      {isRunning ? (
        <Loader2 className="size-3.5 animate-spin text-info motion-reduce:animate-none" aria-hidden="true" />
      ) : (
        <ShieldCheck
          className={cn(
            "size-3.5",
            isBlocked ? "text-destructive" : isReady ? "text-success" : "text-brand",
          )}
          aria-hidden="true"
        />
      )}
      <span>{t(($) => $.detail.review_panel_title)}</span>
      {latestItem && latestItem.round > 1 && (
        <span className="rounded-sm bg-muted px-1 py-0 text-micro font-mono text-muted-foreground tabular-nums">
          R{latestItem.round}
        </span>
      )}
    </Button>
  );
}

function LinkedSubIssueChip({
  wsId,
  issueId,
  label,
  active = false,
  onSelect,
}: {
  wsId: string;
  issueId: string;
  label: string;
  active?: boolean;
  onSelect?: (issueId: string) => void;
}) {
  const ws = useWorkspacePaths();
  const routeRef = useIssueRouteRef(wsId, issueId);

  if (onSelect) {
    return (
      <button
        type="button"
        onClick={() => onSelect(issueId)}
        aria-pressed={active}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-caption font-medium transition-colors duration-150 ease-ui-out motion-reduce:transition-none outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
          active
            ? "border-brand bg-brand/10 text-foreground"
            : "border-border bg-page-canvas text-foreground hover:bg-surface-hover",
        )}
      >
        <Bot className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
        <span>{label}</span>
        <span className="font-mono text-micro text-muted-foreground">
          {String(routeRef)}
        </span>
      </button>
    );
  }

  return (
    <AppLink
      href={ws.issueDetail(routeRef)}
      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-page-canvas px-2.5 py-1 text-caption font-medium text-foreground transition-colors duration-150 ease-ui-out motion-reduce:transition-none hover:bg-surface-hover outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    >
      <Bot className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
      <span>{label}</span>
      <span className="font-mono text-micro text-muted-foreground">
        {String(routeRef)}
      </span>
      <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
    </AppLink>
  );
}

function InlineFindingRow({
  wsId,
  itemId,
  finding,
}: {
  wsId: string;
  itemId: string;
  finding: ReviewFinding;
}) {
  const { t } = useT("autopilots");
  const resolveFindingMut = useResolveReviewFinding(wsId);
  const isOpen = finding.resolution === "open";

  const severityStyles: Record<ReviewFindingSeverity, string> = {
    important: "border-destructive/30 bg-destructive/10 text-destructive",
    nit: "border-border bg-muted text-muted-foreground",
    pre_existing: "border-warning/35 bg-warning/15 text-foreground",
  };

  const handleResolve = (resolution: ReviewFindingResolution) => {
    void resolveFindingMut
      .mutateAsync({
        itemId,
        findingId: finding.id,
        body: { resolution },
      })
      .then(
        () => {
          toast.success(t(($) => $.reviews.findings.toast_updated));
        },
        () => {
          toast.error(t(($) => $.reviews.toast_error));
        },
      );
  };

  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center rounded-md border px-1.5 py-0.5 text-micro font-medium",
              severityStyles[finding.severity],
            )}
          >
            {t(($) => $.reviews.findings.severity[finding.severity])}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md border border-border bg-page-canvas px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
            {finding.source === "security_review" ? (
              <Shield className="size-3 text-destructive" aria-hidden="true" />
            ) : (
              <Sparkles className="size-3 text-info" aria-hidden="true" />
            )}
            <span>{t(($) => $.reviews.layers[finding.source].name)}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-micro font-medium text-muted-foreground tabular-nums">
            <CheckCircle2 className="size-3 text-success" aria-hidden="true" />
            <span>
              {t(($) => $.reviews.findings.verifier_votes, {
                for: finding.votesFor,
                total: finding.votesTotal,
              })}
            </span>
          </span>
        </div>

        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-medium",
            isOpen
              ? "border-warning/35 bg-warning/15 text-foreground"
              : "border-success/25 bg-success/10 text-success",
          )}
        >
          {isOpen ? (
            <AlertTriangle className="size-3" aria-hidden="true" />
          ) : (
            <Check className="size-3" aria-hidden="true" />
          )}
          <span>{t(($) => $.reviews.findings.resolution[finding.resolution])}</span>
        </span>
      </div>

      <div className="space-y-0.5">
        <p className="text-label font-medium text-foreground">{finding.title}</p>
        <p className="text-caption text-muted-foreground">{finding.detail}</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-md border border-border bg-page-canvas px-2 py-0.5 font-mono text-micro text-muted-foreground">
          <FileCode className="size-3 shrink-0" aria-hidden="true" />
          <span>{finding.evidence}</span>
        </span>

        {isOpen ? (
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={resolveFindingMut.isPending}
              onClick={() => handleResolve("fixed")}
            >
              <Check className="size-3" />
              {t(($) => $.reviews.findings.action_mark_fixed)}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={resolveFindingMut.isPending}
              onClick={() => handleResolve("resolved_with_reason")}
            >
              {t(($) => $.reviews.findings.action_resolve)}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={resolveFindingMut.isPending}
              onClick={() => handleResolve("false_positive")}
            >
              {t(($) => $.reviews.findings.action_false_positive)}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={resolveFindingMut.isPending}
            onClick={() => handleResolve("open")}
          >
            {t(($) => $.reviews.findings.action_reopen)}
          </Button>
        )}
      </div>
    </div>
  );
}

function buildRoundLayerResults(
  layers: { id: ReviewLayerId }[],
  item: ReviewItem,
  round: number,
): LayerRunResult[] {
  if (round === item.round) {
    return item.layerResults;
  }
  const roundFindings = item.findings.filter((f) => (f.roundFound || 1) === round);
  const aiCount = roundFindings.filter(
    (f) => f.source === "ai_review" && f.severity === "important",
  ).length;
  const secCount = roundFindings.filter((f) => f.source === "security_review").length;
  const testCount = roundFindings.filter(
    (f) => f.source === "verification" && f.severity === "important",
  ).length;

  return layers.map((layer) => {
    switch (layer.id) {
      case "ai_review":
        return {
          layerId: "ai_review",
          status: aiCount > 0 ? ("failed" as const) : ("passed" as const),
          summary:
            aiCount > 0
              ? `第 ${round} 轮检出 ${aiCount} 项重要问题`
              : `第 ${round} 轮代码审核通过`,
        };
      case "security_review":
        return {
          layerId: "security_review",
          status: secCount > 0 ? ("failed" as const) : ("passed" as const),
          summary:
            secCount > 0
              ? `第 ${round} 轮检出 ${secCount} 项安全问题`
              : `第 ${round} 轮安全审查通过`,
        };
      case "verification":
        return {
          layerId: "verification",
          status: testCount > 0 ? ("failed" as const) : ("passed" as const),
          summary:
            testCount > 0
              ? `第 ${round} 轮检出 ${testCount} 项功能回归`
              : `第 ${round} 轮功能测试通过`,
        };
      case "required_checks":
        return {
          layerId: "required_checks",
          status: "passed" as const,
          summary: "确定性校验规则已就绪",
        };
      default:
        return {
          layerId: layer.id,
          status: "skipped" as const,
          summary: `第 ${round} 轮历史记录`,
        };
    }
  });
}

/**
 * Live Review Progress card / full center view for an Issue.
 * Automatically updates in real time over WebSocket (`review:item_changed`)
 * as 代码审核专家 and 浏览器功能测试助手 execute and report findings.
 */
export function IssueReviewProgressPanel({
  wsId,
  issueId,
  issueStatus,
  currentUserName,
  enabled = true,
  activeSubIssueId,
  onInspectSubIssue,
  onBackToDetail,
  className,
}: {
  wsId: string;
  issueId: string;
  issueStatus?: string;
  currentUserName?: string;
  enabled?: boolean;
  activeSubIssueId?: string | null;
  onInspectSubIssue?: (subIssueId: string) => void;
  onBackToDetail?: () => void;
  className?: string;
}) {
  const { t } = useT("issues");
  const { t: tReview } = useT("autopilots");

  const { data } = useQuery(issueReviewsOptions(wsId, issueId, { enabled }));
  const approveMut = useApproveReviewItem(wsId);
  const dispatchRoundMut = useDispatchReviewItemRound(wsId);
  const pushRevisionMut = usePushReviewItemRevision(wsId);
  const shipMut = useShipReviewItem(wsId);
  const rollbackMut = useRollbackReviewItem(wsId);
  const startReviewMut = useStartReviewForIssue(wsId);

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  // null = follow latest activeItem.round; 0 = all rounds; 1..N = specific round
  const [selectedRound, setSelectedRound] = useState<number | null>(null);
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [promoteToEval, setPromoteToEval] = useState(true);

  useEffect(() => {
    setSelectedRound(null);
  }, [issueId, selectedRunId]);

  const workflow = data?.workflow ?? null;
  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const builtinAgents = data?.builtinAgents ?? {
    codeReviewExpert: null,
    browserTester: null,
  };

  const activeItem: ReviewItem | null = useMemo(() => {
    if (items.length === 0) return null;
    if (selectedRunId) {
      const exact = items.find((it) => it.id === selectedRunId);
      if (exact) return exact;
    }
    return items[0] ?? null;
  }, [items, selectedRunId]);

  const gate = useMemo(
    () => (activeItem && workflow ? evaluateApprovalGate(activeItem, workflow) : null),
    [activeItem, workflow],
  );

  const handleRerunReview = () => {
    if (startReviewMut.isPending) return;
    void startReviewMut.mutateAsync(issueId).then(
      (created) => {
        if (created.id) setSelectedRunId(created.id);
        toast.success(t(($) => $.detail.start_review_success));
      },
      () => {
        toast.error(t(($) => $.detail.start_review_error));
      },
    );
  };

  if (!enabled) return null;

  if (!workflow || !activeItem || !gate) {
    if (issueStatus !== "pending_review" && issueStatus !== "in_review") return null;
    return (
      <section
        aria-label={t(($) => $.detail.review_panel_title)}
        className="my-5 overflow-hidden rounded-2xl border border-surface-border bg-surface shadow-surface"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand/12 text-brand">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
              <span className="text-body font-semibold text-foreground">
                {t(($) => $.detail.review_panel_idle_title)}
              </span>
            </div>
            <p className="text-caption text-muted-foreground">
              {t(($) => $.detail.review_panel_idle_desc)}
            </p>
            {(builtinAgents.codeReviewExpert || builtinAgents.browserTester) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {builtinAgents.codeReviewExpert && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border bg-page-canvas px-2 py-0.5 text-micro font-medium text-foreground">
                    <Lock className="size-2.5 text-muted-foreground" aria-hidden="true" />
                    <span>{builtinAgents.codeReviewExpert.name}</span>
                  </span>
                )}
                {builtinAgents.browserTester && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-border bg-page-canvas px-2 py-0.5 text-micro font-medium text-foreground">
                    <Lock className="size-2.5 text-muted-foreground" aria-hidden="true" />
                    <span>{builtinAgents.browserTester.name}</span>
                  </span>
                )}
              </div>
            )}
          </div>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={startReviewMut.isPending}
            onClick={handleRerunReview}
          >
            {startReviewMut.isPending ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <ShieldCheck className="size-3.5" />
            )}
            {t(($) => $.detail.review_panel_start_now)}
          </Button>
        </div>
      </section>
    );
  }

  const isTerminal =
    activeItem.status === "shipped" || activeItem.status === "reverted";

  const hasAnyRunningLayer = activeItem.layerResults.some(
    (lr) => lr.status === "running",
  );
  const aiLayerRunning =
    activeItem.layerResults.find((lr) => lr.layerId === "ai_review")?.status ===
    "running";
  const testLayerRunning =
    activeItem.layerResults.find((lr) => lr.layerId === "verification")
      ?.status === "running";

  const handleApprove = () => {
    if (approveMut.isPending) return;
    const reviewer =
      currentUserName?.trim() || tReview(($) => $.reviews.default_reviewer);
    void approveMut
      .mutateAsync({
        itemId: activeItem.id,
        body: { approver_name: reviewer },
      })
      .then(
        () => {
          toast.success(tReview(($) => $.reviews.queue.toast_approved, { reviewer }));
        },
        () => {
          toast.error(tReview(($) => $.reviews.toast_error));
        },
      );
  };

  const handleNextRound = () => {
    if (dispatchRoundMut.isPending) return;
    const nextRound = activeItem.round + 1;
    void dispatchRoundMut.mutateAsync(activeItem.id).then(
      () => {
        toast.success(
          tReview(($) => $.reviews.queue.toast_next_round, { round: nextRound }),
        );
      },
      () => {
        toast.error(tReview(($) => $.reviews.toast_error));
      },
    );
  };

  const handlePushRevision = () => {
    if (pushRevisionMut.isPending) return;
    const nextRevision = activeItem.revision + 1;
    void pushRevisionMut.mutateAsync(activeItem.id).then(
      () => {
        toast.info(
          tReview(($) => $.reviews.queue.toast_new_revision, {
            revision: nextRevision,
          }),
        );
      },
      () => {
        toast.error(tReview(($) => $.reviews.toast_error));
      },
    );
  };

  const handleShip = () => {
    if (shipMut.isPending) return;
    void shipMut.mutateAsync(activeItem.id).then(
      () => {
        toast.success(tReview(($) => $.reviews.queue.toast_shipped));
      },
      () => {
        toast.error(tReview(($) => $.reviews.toast_error));
      },
    );
  };

  const handleConfirmRollback = () => {
    if (rollbackMut.isPending) return;
    void rollbackMut
      .mutateAsync({
        itemId: activeItem.id,
        body: { add_to_eval_set: promoteToEval },
      })
      .then(
        () => {
          setRollbackOpen(false);
          toast.success(tReview(($) => $.reviews.queue.toast_rolled_back));
        },
        () => {
          toast.error(tReview(($) => $.reviews.toast_error));
        },
      );
  };

  return (
    <section
      aria-label={t(($) => $.detail.review_panel_title)}
      className={cn(
        "overflow-hidden rounded-2xl border border-surface-border bg-surface shadow-surface",
        className,
      )}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {onBackToDetail && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onBackToDetail}
              className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>{t(($) => $.detail.review_back_to_detail)}</span>
            </Button>
          )}
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand/12 text-brand">
            <ShieldCheck className="size-4" aria-hidden="true" />
          </span>
          <span className="text-body font-semibold text-foreground">
            {t(($) => $.detail.review_panel_title)}
          </span>
          <span className="font-mono text-caption text-muted-foreground tabular-nums">
            {activeItem.identifier}
          </span>
          <ReviewStatusBadge status={activeItem.status} />
          <RiskBadge tier={gate.risk.tier} />
          {hasAnyRunningLayer && (
            <span className="inline-flex items-center gap-1 rounded-full border border-info/30 bg-info/10 px-2 py-0.5 text-micro font-medium text-info">
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              <span>{t(($) => $.detail.review_panel_live)}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-muted-foreground tabular-nums">
            {tReview(($) => $.reviews.queue.revision_and_round, {
              revision: activeItem.revision,
              round: activeItem.round,
              max: workflow.convergence.maxRounds,
            })}
          </span>
          {items.length > 1 && (
            <div className="flex items-center gap-1">
              {items.slice(0, 4).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  aria-pressed={it.id === activeItem.id}
                  onClick={() => setSelectedRunId(it.id)}
                  className={cn(
                    "rounded-md border px-2 py-0.5 font-mono text-micro transition-colors duration-100 ease-ui-out motion-reduce:transition-none outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
                    it.id === activeItem.id
                      ? "border-brand bg-brand/10 text-foreground"
                      : "border-border bg-page-canvas text-muted-foreground hover:text-foreground",
                  )}
                >
                  {it.identifier}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Round Switcher */}
      {(() => {
        const maxRound = Math.max(
          1,
          activeItem.round,
          ...activeItem.findings.map((f) => f.roundFound || 1),
        );
        const effectiveRound = selectedRound === null ? activeItem.round : selectedRound;
        const roundLayerResults =
          effectiveRound === 0
            ? activeItem.layerResults
            : buildRoundLayerResults(workflow.layers, activeItem, effectiveRound);
        const visibleFindings =
          effectiveRound === 0
            ? activeItem.findings
            : activeItem.findings.filter((f) => (f.roundFound || 1) === effectiveRound);

        return (
          <>
            {maxRound >= 1 && (
              <div
                role="tablist"
                aria-label="审核轮次"
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2"
              >
                <div className="flex flex-wrap items-center gap-1">
                {Array.from({ length: maxRound }, (_, idx) => idx + 1).map((r) => {
                    const count = activeItem.findings.filter(
                      (f) => (f.roundFound || 1) === r,
                    ).length;
                    const isActive = effectiveRound === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setSelectedRound(r)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-caption font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
                          isActive
                            ? "border-brand bg-brand/10 text-foreground"
                            : "border-transparent bg-transparent text-muted-foreground hover:bg-surface hover:text-foreground",
                        )}
                      >
                        <span>{t(($) => $.detail.review_round_label, { round: r })}</span>
                        {r === activeItem.round && (
                          <span className="rounded-sm bg-brand/15 px-1 text-micro text-brand">
                            {t(($) => $.detail.review_round_current)}
                          </span>
                        )}
                        <span className="font-mono text-micro text-muted-foreground tabular-nums">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                  {maxRound > 1 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveRound === 0}
                      onClick={() => setSelectedRound(0)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-caption font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
                        effectiveRound === 0
                          ? "border-brand bg-brand/10 text-foreground"
                          : "border-transparent bg-transparent text-muted-foreground hover:bg-surface hover:text-foreground",
                      )}
                    >
                      <span>{t(($) => $.detail.review_round_all)}</span>
                      <span className="font-mono text-micro text-muted-foreground tabular-nums">
                        {activeItem.findings.length}
                      </span>
                    </button>
                  )}
                </div>

                <span className="text-micro text-muted-foreground tabular-nums">
                  {effectiveRound === 0
                    ? `共 ${activeItem.findings.length} 条审核发现`
                    : `第 ${effectiveRound} 轮共 ${visibleFindings.length} 条审核发现`}
                </span>
              </div>
            )}

            {/* Six-Layer Pipeline Strip */}
            <div className="space-y-3 border-b border-border p-4">
              <LayerDefenseStrip
                layers={workflow.layers}
                results={roundLayerResults}
              />

              {/* Built-in Protected Agents + Linked Sub-Issues */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {builtinAgents.codeReviewExpert && (
                    activeItem.aiReviewIssueId && onInspectSubIssue ? (
                      <Button
                        type="button"
                        variant={activeSubIssueId === activeItem.aiReviewIssueId ? "secondary" : "outline"}
                        size="xs"
                        aria-pressed={activeSubIssueId === activeItem.aiReviewIssueId}
                        className={cn(
                          "h-7 gap-1.5 bg-page-canvas text-micro font-medium",
                          activeSubIssueId === activeItem.aiReviewIssueId && "border-brand bg-brand/10",
                        )}
                        onClick={() => onInspectSubIssue(activeItem.aiReviewIssueId!)}
                      >
                        {aiLayerRunning ? (
                          <Loader2 className="size-3 animate-spin text-info motion-reduce:animate-none" aria-hidden="true" />
                        ) : (
                          <Lock className="size-2.5 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span>{builtinAgents.codeReviewExpert.name}</span>
                        <span className="text-brand">
                          {aiLayerRunning
                            ? t(($) => $.detail.review_agent_running)
                            : t(($) => $.detail.review_agent_inspect)}
                        </span>
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-page-canvas px-2 py-0.5 text-micro font-medium text-foreground">
                        <Lock className="size-2.5 text-muted-foreground" aria-hidden="true" />
                        <span>{builtinAgents.codeReviewExpert.name}</span>
                      </span>
                    )
                  )}
                  {builtinAgents.browserTester && (
                    activeItem.testIssueId && onInspectSubIssue ? (
                      <Button
                        type="button"
                        variant={activeSubIssueId === activeItem.testIssueId ? "secondary" : "outline"}
                        size="xs"
                        aria-pressed={activeSubIssueId === activeItem.testIssueId}
                        className={cn(
                          "h-7 gap-1.5 bg-page-canvas text-micro font-medium",
                          activeSubIssueId === activeItem.testIssueId && "border-brand bg-brand/10",
                        )}
                        onClick={() => onInspectSubIssue(activeItem.testIssueId!)}
                      >
                        {testLayerRunning ? (
                          <Loader2 className="size-3 animate-spin text-info motion-reduce:animate-none" aria-hidden="true" />
                        ) : (
                          <Lock className="size-2.5 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span>{builtinAgents.browserTester.name}</span>
                        <span className="text-brand">
                          {testLayerRunning
                            ? t(($) => $.detail.review_agent_running)
                            : t(($) => $.detail.review_agent_inspect)}
                        </span>
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md border border-border bg-page-canvas px-2 py-0.5 text-micro font-medium text-foreground">
                        <Lock className="size-2.5 text-muted-foreground" aria-hidden="true" />
                        <span>{builtinAgents.browserTester.name}</span>
                      </span>
                    )
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeItem.aiReviewIssueId && (
                    <LinkedSubIssueChip
                      wsId={wsId}
                      issueId={activeItem.aiReviewIssueId}
                      label={tReview(($) => $.reviews.queue.issue_ai_review)}
                      active={activeSubIssueId === activeItem.aiReviewIssueId}
                      onSelect={onInspectSubIssue}
                    />
                  )}
                  {activeItem.testIssueId && (
                    <LinkedSubIssueChip
                      wsId={wsId}
                      issueId={activeItem.testIssueId}
                      label={tReview(($) => $.reviews.queue.issue_browser_test)}
                      active={activeSubIssueId === activeItem.testIssueId}
                      onSelect={onInspectSubIssue}
                    />
                  )}
                  {activeItem.rollbackIssueId && (
                    <LinkedSubIssueChip
                      wsId={wsId}
                      issueId={activeItem.rollbackIssueId}
                      label={tReview(($) => $.reviews.queue.issue_rollback)}
                      active={activeSubIssueId === activeItem.rollbackIssueId}
                      onSelect={onInspectSubIssue}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Findings List */}
            {visibleFindings.length > 0 ? (
              <div className="divide-y divide-border border-b border-border">
                {visibleFindings.map((finding) => (
                  <InlineFindingRow
                    key={finding.id}
                    wsId={wsId}
                    itemId={activeItem.id}
                    finding={finding}
                  />
                ))}
              </div>
            ) : (
              <div className="border-b border-border px-4 py-6 text-center text-caption text-muted-foreground">
                {effectiveRound === 0
                  ? "暂无审核发现问题。"
                  : `第 ${effectiveRound} 轮暂未记录审核发现问题。`}
              </div>
            )}

            {/* PR & Commit Delivery Summary (Explicit visibility) */}
            {(() => {
              const rolloutResult = activeItem.layerResults.find(
                (lr) => lr.layerId === "rollout_recovery",
              );
              const showDelivery =
                Boolean(activeItem.prUrl) ||
                activeItem.changedPaths.length > 0 ||
                activeItem.status === "shipped" ||
                Boolean(rolloutResult?.summary);
              if (!showDelivery) return null;

              return (
                <div
                  data-testid="review-pr-delivery-card"
                  className="space-y-2 border-b border-border bg-muted/15 px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-caption font-medium text-foreground">
                      <GitMerge className="size-3.5 text-brand" aria-hidden="true" />
                      <span>{t(($) => $.detail.review_pr_delivery_title)}</span>
                    </div>
                    {activeItem.prUrl ? (
                      <a
                        href={activeItem.prUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-brand/30 bg-brand/10 px-2 py-0.5 text-caption font-medium text-brand hover:underline"
                      >
                        <span>{t(($) => $.detail.review_view_main_pr)}</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-micro text-muted-foreground">
                        {rolloutResult?.summary || t(($) => $.detail.review_pr_pending)}
                      </span>
                    )}
                  </div>

                  {activeItem.summary && (
                    <p className="text-caption text-muted-foreground line-clamp-2">
                      {t(($) => $.detail.review_delivery_summary, { summary: activeItem.summary })}
                    </p>
                  )}

                  {activeItem.changedPaths.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-micro text-muted-foreground">
                        {t(($) => $.detail.review_changed_files, { count: activeItem.changedPaths.length })}
                      </span>
                      {activeItem.changedPaths.slice(0, 8).map((p) => (
                        <span
                          key={p}
                          className="inline-flex items-center gap-1 rounded-sm border border-border bg-page-canvas px-1.5 py-0.5 font-mono text-micro text-foreground"
                        >
                          <FileCode className="size-3 text-muted-foreground" aria-hidden="true" />
                          <span>{p}</span>
                        </span>
                      ))}
                      {activeItem.changedPaths.length > 8 && (
                        <span className="text-micro text-muted-foreground">
                          {t(($) => $.detail.review_more_files, { count: activeItem.changedPaths.length - 8 })}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        );
      })()}

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/30 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
          {workflow.layers.some((l) => l.id === "human_approval" && l.enabled) ? (
            <>
              <User className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="font-medium text-foreground tabular-nums">
                {tReview(($) => $.reviews.queue.approvals_progress, {
                  current: gate.validHumanApprovals,
                  required: gate.risk.requiredHumanApprovals,
                })}
              </span>
              {activeItem.humanApprovals.length > 0 && (
                <span className="text-micro text-muted-foreground">
                  {activeItem.humanApprovals
                    .map((a) => a.approverName)
                    .join(", ")}
                </span>
              )}
            </>
          ) : (
            <span className="text-caption text-muted-foreground">
              {t(($) => $.detail.review_auto_pr_hint)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isTerminal ? (
            <>
              {workflow.layers.some((l) => l.id === "human_approval" && l.enabled) && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={approveMut.isPending}
                  onClick={handleApprove}
                >
                  <CheckCircle2 className="size-3.5" />
                  {tReview(($) => $.reviews.queue.action_human_approve)}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={dispatchRoundMut.isPending}
                onClick={handleNextRound}
              >
                <RefreshCw className="size-3.5" />
                {tReview(($) => $.reviews.queue.action_next_round)}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={pushRevisionMut.isPending}
                onClick={handlePushRevision}
              >
                {tReview(($) => $.reviews.queue.action_push_revision)}
              </Button>
              <Button
                type="button"
                variant="default"
                size="xs"
                disabled={!gate.canShip || shipMut.isPending}
                onClick={handleShip}
              >
                <GitMerge className="size-3.5" />
                {tReview(($) => $.reviews.queue.action_ship)}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={startReviewMut.isPending}
                onClick={handleRerunReview}
              >
                <RefreshCw className="size-3.5" />
                {t(($) => $.detail.review_panel_rerun)}
              </Button>
              {activeItem.status === "shipped" && (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  onClick={() => setRollbackOpen(true)}
                >
                  <RotateCcw className="size-3.5" />
                  {tReview(($) => $.reviews.queue.action_rollback)}
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Destructive Rollback Confirmation */}
      <AlertDialog open={rollbackOpen} onOpenChange={setRollbackOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tReview(($) => $.reviews.rollback_dialog.title)}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tReview(($) => $.reviews.rollback_dialog.description)}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-3">
            <div className="min-w-0">
              <div className="text-label font-medium text-foreground">
                {tReview(($) => $.reviews.rollback_dialog.add_to_eval)}
              </div>
              <div className="text-caption text-muted-foreground">
                {tReview(($) => $.reviews.rollback_dialog.add_to_eval_hint)}
              </div>
            </div>
            <Switch
              checked={promoteToEval}
              onCheckedChange={setPromoteToEval}
              aria-label={tReview(($) => $.reviews.rollback_dialog.add_to_eval)}
            />
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel>
              {tReview(($) => $.reviews.common.cancel)}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={rollbackMut.isPending}
              onClick={handleConfirmRollback}
            >
              {tReview(($) => $.reviews.rollback_dialog.confirm)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
