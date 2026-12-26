"use client";

import type { InboxTreeMeta } from "@multica/core/inbox/tree";
import { cn } from "@multica/ui/lib/utils";

const MAX_VISUAL_DEPTH = 3;

/**
 * Renders tree-indentation guides and L/T connectors for nested child issues
 * in inbox lists. Returns null for root/standalone/orphan rows (`depth === 0`).
 */
export function InboxTreeBranch({
  meta,
  align = "center",
  className,
}: {
  meta?: InboxTreeMeta;
  /** "top" aligns the horizontal branch to the first line of a two-line row. */
  align?: "center" | "top";
  className?: string;
}) {
  if (!meta || meta.depth <= 0) return null;

  const visualDepth = Math.min(meta.depth, MAX_VISUAL_DEPTH);
  const topAligned = align === "top";

  return (
    <span
      aria-hidden
      data-inbox-tree-branch=""
      className={cn("flex shrink-0 self-stretch items-stretch", className)}
    >
      {Array.from({ length: visualDepth }, (_, level) => {
        const isCurrentBranch = level === visualDepth - 1;
        if (!isCurrentBranch) {
          const hasLine = meta.ancestorHasNextSibling[level] ?? false;
          return (
            <span key={level} className="relative w-3.5 shrink-0">
              {hasLine && (
                <span className="absolute left-1.5 -top-1 -bottom-1 w-px bg-border" />
              )}
            </span>
          );
        }

        return (
          <span key={level} className="relative w-3.5 shrink-0">
            {/* Vertical trunk: full height if more siblings follow, or stops at the branch point. */}
            <span
              className={cn(
                "absolute left-1.5 -top-1.5 w-px bg-border",
                meta.isLastChild
                  ? topAligned
                    ? "h-[21px]"
                    : "h-[calc(50%+6px)]"
                  : "-bottom-1.5",
              )}
            />
            {/* Horizontal branch pointing into the child row's icon/avatar. */}
            <span
              className={cn(
                "absolute left-1.5 h-px w-2 bg-border",
                topAligned ? "top-[15px]" : "top-1/2",
              )}
            />
          </span>
        );
      })}
    </span>
  );
}
