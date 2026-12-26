"use client";

import type { ReactNode } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  User,
  XCircle,
} from "@multica/ui/icons";
import type {
  LayerRunResult,
  LayerRunStatus,
  ReviewDomain,
  ReviewItemStatus,
  ReviewLayerConfig,
  ReviewLayerId,
  RiskTier,
} from "@multica/core/reviews";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

/**
 * Apple HIG Segmented Control (segmented-controls.md):
 * equal-width text options for switching between 2-5 closely related choices.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = "default",
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string; count?: number }[];
  ariaLabel: string;
  size?: "sm" | "default";
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-grid auto-cols-fr grid-flow-col items-center gap-0.5 rounded-lg bg-muted p-0.5 border border-border",
        className,
      )}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-150 ease-ui-out motion-reduce:transition-none outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
              size === "sm"
                ? "min-h-7 px-2.5 text-caption"
                : "min-h-8 px-3 text-label",
              selected
                ? "bg-surface text-foreground shadow-surface"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-micro leading-none tabular-nums",
                  selected
                    ? "bg-muted text-foreground"
                    : "bg-surface/60 text-muted-foreground",
                )}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Apple HIG Grouped Inset Section (lists-and-tables.md > Style):
 * opaque surface card in the content layer with hairline dividers.
 */
export function GroupedSection({
  title,
  description,
  trailing,
  children,
  className,
}: {
  title: string;
  description?: string;
  trailing?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-2", className)}>
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h3 className="text-caption font-semibold tracking-tight text-muted-foreground">
            {title}
          </h3>
          {description && (
            <p className="mt-0.5 text-caption text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {trailing && <div className="shrink-0">{trailing}</div>}
      </div>
      <div className="overflow-hidden rounded-xl border border-surface-border bg-surface divide-y divide-border shadow-surface">
        {children}
      </div>
    </section>
  );
}

export function GroupedRow({
  icon,
  title,
  description,
  trailing,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-12 items-center justify-between gap-4 px-4 py-3",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-muted-foreground">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <div className="text-body font-medium text-foreground">{title}</div>
          {description && (
            <div className="mt-0.5 text-caption text-muted-foreground">
              {description}
            </div>
          )}
        </div>
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </div>
  );
}

/**
 * Risk tier badge: always pairs icon + text + semantic tone (accessibility.md > Vision).
 */
export function RiskBadge({ tier }: { tier: RiskTier }) {
  const { t } = useT("autopilots");
  const config: Record<
    RiskTier,
    { icon: typeof Shield; className: string; label: string }
  > = {
    low: {
      icon: CheckCircle2,
      className: "bg-success/10 text-success border-success/25",
      label: t(($) => $.reviews.risk.low),
    },
    medium: {
      icon: AlertTriangle,
      className: "bg-warning/15 text-foreground border-warning/35",
      label: t(($) => $.reviews.risk.medium),
    },
    high: {
      icon: Shield,
      className: "bg-destructive/10 text-destructive border-destructive/25",
      label: t(($) => $.reviews.risk.high),
    },
  };
  const { icon: Icon, className, label } = config[tier];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-medium whitespace-nowrap",
        className,
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

/**
 * Review item lifecycle badge: icon + text + semantic color.
 */
export function ReviewStatusBadge({ status }: { status: ReviewItemStatus }) {
  const { t } = useT("autopilots");
  const map: Record<
    ReviewItemStatus,
    { icon: typeof CheckCircle2; className: string; label: string }
  > = {
    in_review: {
      icon: Sparkles,
      className: "bg-info/10 text-info border-info/25",
      label: t(($) => $.reviews.status.in_review),
    },
    needs_human: {
      icon: User,
      className: "bg-brand/10 text-brand border-brand/25",
      label: t(($) => $.reviews.status.needs_human),
    },
    blocked: {
      icon: XCircle,
      className: "bg-destructive/10 text-destructive border-destructive/25",
      label: t(($) => $.reviews.status.blocked),
    },
    ready: {
      icon: CheckCircle2,
      className: "bg-success/10 text-success border-success/25",
      label: t(($) => $.reviews.status.ready),
    },
    shipped: {
      icon: ShieldCheck,
      className: "bg-muted text-foreground border-border",
      label: t(($) => $.reviews.status.shipped),
    },
    reverted: {
      icon: RotateCcw,
      className: "bg-destructive/10 text-destructive border-destructive/25",
      label: t(($) => $.reviews.status.reverted),
    },
  };
  const { icon: Icon, className, label } = map[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-medium whitespace-nowrap",
        className,
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function DomainBadge({ domain }: { domain: ReviewDomain }) {
  const { t } = useT("autopilots");
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-caption font-medium text-muted-foreground">
      <Layers className="size-3 shrink-0" aria-hidden="true" />
      <span>{t(($) => $.reviews.domain[domain])}</span>
    </span>
  );
}

export function AuthorOriginBadge({
  authorType,
  authorName,
  trusted,
}: {
  authorType: "agent" | "human";
  authorName: string;
  trusted: boolean;
}) {
  const { t } = useT("autopilots");
  const Icon = authorType === "agent" ? Bot : User;
  return (
    <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
      <Icon className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
      <span className="font-medium text-foreground">{authorName}</span>
      <span className="rounded-md bg-muted px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
        {authorType === "agent"
          ? t(($) => $.reviews.author_type.agent)
          : t(($) => $.reviews.author_type.human)}
      </span>
      {trusted && (
        <span className="inline-flex items-center gap-0.5 text-micro text-success">
          <CheckCircle2 className="size-3" aria-hidden="true" />
          <span>{t(($) => $.reviews.trusted_author)}</span>
        </span>
      )}
    </span>
  );
}

const LAYER_STATUS_STYLE: Record<
  LayerRunStatus,
  { icon: typeof CheckCircle2; dotClass: string; badgeClass: string }
> = {
  passed: {
    icon: CheckCircle2,
    dotClass: "text-success",
    badgeClass: "border-success/25 bg-success/10 text-success",
  },
  failed: {
    icon: XCircle,
    dotClass: "text-destructive",
    badgeClass: "border-destructive/25 bg-destructive/10 text-destructive",
  },
  running: {
    icon: Clock,
    dotClass: "text-info",
    badgeClass: "border-info/25 bg-info/10 text-info",
  },
  waiting_human: {
    icon: User,
    dotClass: "text-brand",
    badgeClass: "border-brand/25 bg-brand/10 text-brand",
  },
  skipped: {
    icon: Minus,
    dotClass: "text-muted-foreground",
    badgeClass: "border-border bg-muted text-muted-foreground",
  },
};

/**
 * Signature visual element: the 6-Layer Continuous Defense Strip.
 * Displays each layer's role (Automated / Human-scaled / Recovery) and verdict
 * with icon + text so status is scannable at a glance.
 */
export function LayerDefenseStrip({
  layers,
  results,
}: {
  layers: ReviewLayerConfig[];
  results: LayerRunResult[];
}) {
  const { t } = useT("autopilots");
  const resultMap = new Map(results.map((r) => [r.layerId, r]));

  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {layers.map((layer, index) => {
        const res = resultMap.get(layer.id);
        const status: LayerRunStatus = !layer.enabled
          ? "skipped"
          : (res?.status ?? "skipped");
        const style = LAYER_STATUS_STYLE[status];
        const StatusIcon = style.icon;
        const roleLabel = t(($) => $.reviews.layer_role[layer.role]);

        return (
          <div
            key={layer.id}
            className={cn(
              "flex flex-col justify-between gap-2 rounded-xl border bg-surface p-3 transition-colors duration-150 ease-ui-out motion-reduce:transition-none",
              status === "failed"
                ? "border-destructive/35"
                : status === "waiting_human"
                  ? "border-brand/35"
                  : "border-surface-border",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-micro font-semibold text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <span className="truncate text-label font-semibold text-foreground">
                    {t(($) => $.reviews.layers[layer.id].name)}
                  </span>
                </div>
                <span className="mt-0.5 inline-block text-micro text-muted-foreground">
                  {roleLabel}
                </span>
              </div>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-medium",
                  style.badgeClass,
                )}
              >
                <StatusIcon className="size-3 shrink-0" aria-hidden="true" />
                <span>{t(($) => $.reviews.layer_status[status])}</span>
              </span>
            </div>
            <p className="line-clamp-2 text-caption text-muted-foreground">
              {res?.summary ?? t(($) => $.reviews.layers[layer.id].summary)}
            </p>
            {res?.durationSec !== undefined && res.durationSec > 0 && (
              <div className="flex items-center gap-1 text-micro text-muted-foreground tabular-nums">
                <Clock className="size-3 shrink-0" aria-hidden="true" />
                <span>
                  {t(($) => $.reviews.duration_seconds, {
                    seconds: res.durationSec,
                  })}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * macOS-style compact numeric stepper with accessible decrease/increase buttons.
 */
export function NumericStepper({
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
  decreaseLabel,
  increaseLabel,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (next: number) => void;
  decreaseLabel: string;
  increaseLabel: string;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-page-canvas p-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={decreaseLabel}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - step))}
      >
        <Minus className="size-3" />
      </Button>
      <span className="min-w-10 px-1.5 text-center text-label font-medium text-foreground tabular-nums">
        {value}
        {suffix ?? ""}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={increaseLabel}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + step))}
      >
        <Plus className="size-3" />
      </Button>
    </div>
  );
}

export function LayerRoleTag({ role }: { role: ReviewLayerConfig["role"] }) {
  const { t } = useT("autopilots");
  const styles: Record<ReviewLayerConfig["role"], string> = {
    automated: "bg-info/10 text-info border-info/25",
    human_scaled: "bg-brand/10 text-brand border-brand/25",
    recovery: "bg-success/10 text-success border-success/25",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 text-micro font-medium",
        styles[role],
      )}
    >
      {t(($) => $.reviews.layer_role[role])}
    </span>
  );
}

export function layerIcon(layerId: ReviewLayerId) {
  switch (layerId) {
    case "verification":
      return <CheckCircle2 className="size-4" aria-hidden="true" />;
    case "required_checks":
      return <Layers className="size-4" aria-hidden="true" />;
    case "ai_review":
      return <Sparkles className="size-4" aria-hidden="true" />;
    case "security_review":
      return <ShieldCheck className="size-4" aria-hidden="true" />;
    case "human_approval":
      return <User className="size-4" aria-hidden="true" />;
    case "rollout_recovery":
      return <RotateCcw className="size-4" aria-hidden="true" />;
  }
}
