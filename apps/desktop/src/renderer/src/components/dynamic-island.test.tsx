import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DynamicIslandSnapshot } from "../../../shared/dynamic-island";
import { DynamicIslandView } from "./dynamic-island";

const mockReducedMotion = vi.fn(() => true);

vi.mock("@multica/core/appearance", () => ({
  useReducedMotion: () => mockReducedMotion(),
}));

vi.mock("@multica/views/i18n", () => ({
  useT: () => ({
    t: (selector: (s: Record<string, unknown>) => unknown, vars?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        "desktop.dynamic_island.region_label": "Desktop Dynamic Island",
        "desktop.dynamic_island.kind.needs_attention": "Needs attention",
        "desktop.dynamic_island.kind.completed": "Completed",
        "desktop.dynamic_island.kind.running": "Running",
        "desktop.dynamic_island.idle.status": "Ready",
        "desktop.dynamic_island.idle.title": "All caught up",
        "desktop.dynamic_island.idle.description": "New alerts and task completions will appear here.",
        "desktop.dynamic_island.filters.all": "All",
        "desktop.dynamic_island.filters.attention": "Pending",
        "desktop.dynamic_island.filters.running": "Running",
        "desktop.dynamic_island.summary.running_count": `${vars?.count ?? 0} running`,
        "desktop.dynamic_island.summary.completed_count": `${vars?.count ?? 0} done`,
        "desktop.dynamic_island.summary.attention_count": `${vars?.count ?? 0} pending`,
        "desktop.dynamic_island.views.all_issues": "All issues",
        "desktop.dynamic_island.views.my_work": "My work",
        "desktop.dynamic_island.views.working": "Running",
        "desktop.dynamic_island.views.pending_review": "Pending review",
        "desktop.dynamic_island.views.in_review": "In review",
        "desktop.dynamic_island.views.subscribed": "Subscribed",
        "desktop.dynamic_island.views.completed": "Completed",
        "desktop.dynamic_island.reasons.question": "Waiting for your answer",
        "desktop.dynamic_island.reasons.issue_done": "Issue completed",
        "desktop.dynamic_island.actions.open_attention": "Respond now",
        "desktop.dynamic_island.actions.open_completed": "View result",
        "desktop.dynamic_island.actions.open_app": "Open Multica",
        "desktop.dynamic_island.actions.collapse": "Collapse",
        "desktop.dynamic_island.actions.expand": "Expand details",
        "desktop.dynamic_island.actions.dismiss": "Dismiss reminder",
        "desktop.dynamic_island.actions.dismiss_all": "Clear all",
      };
      const pathParts: string[] = [];
      const tracker: unknown = new Proxy(
        {},
        {
          get: (_target, prop) => {
            if (typeof prop === "string") pathParts.push(prop);
            return tracker;
          },
        },
      );
      selector(tracker as Record<string, unknown>);
      const key = pathParts.join(".");
      return map[key] ?? key;
    },
  }),
}));

const BASE_SNAPSHOT: DynamicIslandSnapshot = {
  items: [
    {
      slug: "dione-dhju",
      itemId: "item-1",
      issueKey: "issue-1",
      issueIdentifier: "DION-9",
      kind: "needs_attention",
      reason: "question",
      title: "Add desktop dynamic island",
      body: "[@chenzetong](mention://member/0f96a87d-f0ec-48af-86dd-f1ee125b9720) Need confirmation on placement",
      createdAt: "2026-12-26T03:00:00Z",
    },
    {
      slug: "dione-dhju",
      itemId: "item-2",
      issueKey: "issue-2",
      issueIdentifier: "DION-8",
      kind: "completed",
      reason: "issue_done",
      title: "Fix notification routing",
      body: "",
      createdAt: "2026-12-26T02:55:00Z",
    },
  ],
  activeTasks: [
    {
      taskId: "task-1",
      agentName: "Fullstack",
      title: "Polish notch transitions",
      identifier: "DION-23",
      workspaceSlug: "dione-dhju",
      path: "/dione-dhju/issues/DION-23",
      provider: "Claude",
      phase: "running",
      startedAt: new Date(Date.now() - 120_000).toISOString(),
    },
  ],
  activeIndex: 0,
  mode: "expanded",
};

describe("DynamicIslandView", () => {
  afterEach(() => {
    cleanup();
    mockReducedMotion.mockReturnValue(true);
  });

  it("renders multi-session expanded list with sanitized mention text, running tasks, and filter tabs", () => {
    const onAction = vi.fn();
    render(<DynamicIslandView snapshot={BASE_SNAPSHOT} onAction={onAction} />);

    expect(screen.getByText("DION-9")).toBeInTheDocument();
    expect(screen.getByText("@chenzetong Need confirmation on placement")).toBeInTheDocument();
    expect(screen.getByText("DION-8")).toBeInTheDocument();
    expect(screen.getByText("DION-23")).toBeInTheDocument();
    expect(screen.getByText(/Polish notch transitions/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Respond now" }));
    expect(onAction).toHaveBeenCalledWith({ type: "open", itemId: "item-1" });

    fireEvent.click(screen.getByText(/Polish notch transitions/));
    expect(onAction).toHaveBeenCalledWith({ type: "open_task", taskId: "task-1" });

    // Switch filter tab to Running only
    fireEvent.click(screen.getByRole("button", { name: "Running" }));
    expect(screen.queryByText("DION-9")).not.toBeInTheDocument();
    expect(screen.getByText(/DION-23/)).toBeInTheDocument();
  });

  it("shows only icon + number for non-zero watched workflow statuses and falls back to Ready when all are zero", () => {
    const onAction = vi.fn();
    const { container, rerender } = render(
      <DynamicIslandView
        snapshot={{
          items: [BASE_SNAPSHOT.items[1]!],
          activeTasks: BASE_SNAPSHOT.activeTasks,
          watchedViews: ["in_progress", "done"],
          viewCounts: { in_progress: 3, done: 0 },
          statusCatalog: [
            { key: "in_progress", label: "In Progress", category: "started" },
            { key: "done", label: "Done", category: "done" },
          ],
          activeIndex: 0,
          mode: "compact",
        }}
        onAction={onAction}
      />,
    );

    const pill = container.querySelector('[data-status-pill="in_progress"]');
    expect(pill).toHaveTextContent("3");
    expect(pill).not.toHaveTextContent("In Progress");
    expect(container.querySelector('[data-status-pill="done"]')).toBeNull();
    expect(pill?.querySelector('[data-mc="status-icon"]')).not.toBeNull();

    rerender(
      <DynamicIslandView
        snapshot={{
          items: [],
          activeTasks: [],
          watchedViews: ["in_progress", "done"],
          viewCounts: { in_progress: 0, done: 0 },
          activeIndex: 0,
          mode: "compact",
        }}
        onAction={onAction}
      />,
    );
    expect(screen.getByText("Multica")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand details" }));
    expect(onAction).toHaveBeenCalledWith({ type: "set_expanded", expanded: true });
  });

  it("renders handling agent avatar image inside cards when available", () => {
    render(
      <DynamicIslandView
        snapshot={{
          items: [
            {
              ...BASE_SNAPSHOT.items[0]!,
              actorName: "Fullstack Engineer",
              actorAvatarUrl: "https://example.com/agent.png",
              actorType: "agent",
            },
          ],
          activeTasks: [],
          activeIndex: 0,
          mode: "expanded",
        }}
        onAction={vi.fn()}
      />,
    );
    const img = screen.getByRole("img", { name: "Fullstack Engineer" });
    expect(img).toHaveAttribute("src", "https://example.com/agent.png");
  });

  it("emits set_hover only from the visible capsule and recovers hover on pointermove inside capsule", () => {
    const onAction = vi.fn();
    const { container } = render(
      <DynamicIslandView snapshot={BASE_SNAPSHOT} onAction={onAction} />,
    );

    const outerPadding = container.firstElementChild as HTMLElement;
    const capsule = container.querySelector('[data-slot="dynamic-island"]') as HTMLElement;

    fireEvent.pointerEnter(outerPadding);
    expect(onAction).not.toHaveBeenCalled();

    fireEvent.pointerMove(capsule);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: true });

    fireEvent.pointerMove(capsule);
    expect(onAction).toHaveBeenCalledTimes(1);

    fireEvent.pointerLeave(capsule);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: false });

    fireEvent.pointerEnter(capsule);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: true });
  });

  it("collapses expanded notch when clicking anywhere on the top bezel header row and resets hover cache", () => {
    const onAction = vi.fn();
    const { container } = render(
      <DynamicIslandView snapshot={BASE_SNAPSHOT} onAction={onAction} />,
    );

    const capsule = container.querySelector('[data-slot="dynamic-island"]') as HTMLElement;
    const header = container.querySelector('[data-slot="dynamic-island-header"]') as HTMLElement;
    expect(header).toBeInTheDocument();

    fireEvent.pointerEnter(capsule);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: true });

    fireEvent.click(header);
    expect(onAction).toHaveBeenCalledWith({ type: "set_expanded", expanded: false });

    onAction.mockClear();
    fireEvent.pointerMove(capsule);
    expect(onAction).toHaveBeenCalledWith({ type: "set_hover", hovering: true });
  });

  it("renders persistent idle pill when no watched views are selected and expands to open-app card", () => {
    const onAction = vi.fn();
    const { container, rerender } = render(
      <DynamicIslandView
        snapshot={{ items: [], activeTasks: [], watchedViews: [], activeIndex: 0, mode: "compact" }}
        onAction={onAction}
      />,
    );
    const capsule = container.querySelector('[data-slot="dynamic-island"]');
    expect(capsule).toHaveAttribute("data-kind", "idle");
    expect(capsule).toHaveAttribute("data-mode", "compact");
    expect(screen.getByText("Multica")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand details" }));
    expect(onAction).toHaveBeenCalledWith({ type: "set_expanded", expanded: true });

    rerender(
      <DynamicIslandView
        snapshot={{ items: [], activeTasks: [], activeIndex: 0, mode: "expanded" }}
        onAction={onAction}
      />,
    );
    expect(screen.getByText("All caught up")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Multica" }));
    expect(onAction).toHaveBeenCalledWith({ type: "focus_main" });
  });

  it("displays tasks of all statuses in the expanded list even when not in watchedViews", () => {
    const onAction = vi.fn();
    render(
      <DynamicIslandView
        snapshot={{
          items: [],
          activeTasks: [],
          watchedViews: ["in_progress", "done"],
          viewCounts: {
            backlog: 1,
            todo: 1,
            in_progress: 1,
            in_review: 1,
            pending_review: 1,
            blocked: 1,
            done: 1,
            cancelled: 1,
          },
          statusCatalog: [
            { key: "backlog", label: "Backlog", category: "unstarted" },
            { key: "todo", label: "Todo", category: "unstarted" },
            { key: "in_progress", label: "In Progress", category: "started" },
            { key: "in_review", label: "In Review", category: "started" },
            { key: "pending_review", label: "Pending Review", category: "started" },
            { key: "blocked", label: "Blocked", category: "started" },
            { key: "done", label: "Done", category: "done" },
            { key: "cancelled", label: "Cancelled", category: "closed" },
          ],
          watchedIssues: [
            {
              issueId: "iss-pending-review",
              identifier: "DION-30",
              title: "Review payment webhook",
              status: "pending_review",
              workspaceSlug: "dione-dhju",
              path: "/dione-dhju/issues/DION-30",
            },
            {
              issueId: "iss-in-review",
              identifier: "DION-31",
              title: "Audit auth flow",
              status: "in_review",
              workspaceSlug: "dione-dhju",
              path: "/dione-dhju/issues/DION-31",
            },
            {
              issueId: "iss-blocked",
              identifier: "DION-32",
              title: "Waiting for staging key",
              status: "blocked",
              workspaceSlug: "dione-dhju",
              path: "/dione-dhju/issues/DION-32",
            },
            {
              issueId: "iss-todo",
              identifier: "DION-33",
              title: "Write release notes",
              status: "todo",
              workspaceSlug: "dione-dhju",
              path: "/dione-dhju/issues/DION-33",
            },
            {
              issueId: "iss-in-progress",
              identifier: "DION-34",
              title: "Implement metrics export",
              status: "in_progress",
              workspaceSlug: "dione-dhju",
              path: "/dione-dhju/issues/DION-34",
            },
            {
              issueId: "iss-cancelled",
              identifier: "DION-35",
              title: "Legacy migration script",
              status: "cancelled",
              workspaceSlug: "dione-dhju",
              path: "/dione-dhju/issues/DION-35",
            },
          ],
          activeIndex: 0,
          mode: "expanded",
        }}
        onAction={onAction}
      />,
    );

    // Must not fall back to idle empty state
    expect(screen.queryByText("All caught up")).not.toBeInTheDocument();

    // Every status appears under "All" with its status label
    expect(screen.getByText("DION-30")).toBeInTheDocument();
    expect(screen.getByText("Pending Review")).toBeInTheDocument();
    expect(screen.getByText("DION-31")).toBeInTheDocument();
    expect(screen.getByText("In Review")).toBeInTheDocument();
    expect(screen.getByText("DION-32")).toBeInTheDocument();
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(screen.getByText("DION-33")).toBeInTheDocument();
    expect(screen.getByText("Todo")).toBeInTheDocument();
    expect(screen.getByText("DION-34")).toBeInTheDocument();
    expect(screen.getByText("In Progress")).toBeInTheDocument();
    expect(screen.getByText("DION-35")).toBeInTheDocument();
    expect(screen.getByText("Cancelled")).toBeInTheDocument();

    // Clicking an issue card dispatches open_issue
    fireEvent.click(screen.getByText("Review payment webhook"));
    expect(onAction).toHaveBeenCalledWith({
      type: "open_issue",
      issueId: "iss-pending-review",
    });

    // "Pending" filter tab shows review/blocked issues
    fireEvent.click(screen.getByRole("button", { name: "Pending" }));
    expect(screen.getByText("DION-30")).toBeInTheDocument();
    expect(screen.getByText("DION-31")).toBeInTheDocument();
    expect(screen.getByText("DION-32")).toBeInTheDocument();
    expect(screen.queryByText("DION-33")).not.toBeInTheDocument();
    expect(screen.queryByText("DION-34")).not.toBeInTheDocument();

    // "Running" filter tab shows in_progress issues
    fireEvent.click(screen.getByRole("button", { name: "Running" }));
    expect(screen.getByText("DION-34")).toBeInTheDocument();
    expect(screen.queryByText("DION-30")).not.toBeInTheDocument();
  });

  it("does not double-count an active task whose issue is still in todo when viewCounts is present", () => {
    const { container } = render(
      <DynamicIslandView
        snapshot={{
          items: [],
          activeTasks: BASE_SNAPSHOT.activeTasks,
          watchedViews: ["backlog", "todo", "in_progress", "pending_review", "done"],
          viewCounts: { todo: 1, pending_review: 1 },
          statusCatalog: [
            { key: "todo", label: "Todo", category: "unstarted" },
            { key: "in_progress", label: "In Progress", category: "started" },
            { key: "pending_review", label: "Pending Review", category: "started" },
          ],
          activeIndex: 0,
          mode: "compact",
        }}
        onAction={vi.fn()}
      />,
    );

    const pills = container.querySelectorAll("[data-status-pill]");
    expect(pills).toHaveLength(2);
    expect(container.querySelector('[data-status-pill="todo"]')).toHaveTextContent("1");
    expect(container.querySelector('[data-status-pill="pending_review"]')).toHaveTextContent("1");
    expect(container.querySelector('[data-status-pill="in_progress"]')).toBeNull();
  });

  it("applies configured live status animation mode (fade, spin, none) cleanly without halo overlay", () => {
    mockReducedMotion.mockReturnValue(false);
    const makeSnapshot = (animation: "fade" | "spin" | "none"): DynamicIslandSnapshot => ({
      items: [],
      activeTasks: [],
      watchedViews: ["in_progress", "todo"],
      animation,
      viewCounts: { in_progress: 1, todo: 1 },
      statusCatalog: [
        { key: "in_progress", label: "In Progress", category: "started" },
        { key: "todo", label: "Todo", category: "unstarted" },
      ],
      activeIndex: 0,
      mode: "compact",
    });

    const { container, rerender } = render(
      <DynamicIslandView snapshot={makeSnapshot("fade")} onAction={vi.fn()} />,
    );
    const getLiveWrapper = () =>
      container.querySelector('[data-status-pill="in_progress"] [data-live-animation]');

    expect(getLiveWrapper()).toHaveAttribute("data-live-animation", "fade");
    expect(getLiveWrapper()).toHaveClass("dynamic-island-icon-fade");
    expect(
      container.querySelector('[data-status-pill="todo"] [data-live-animation]'),
    ).toHaveAttribute("data-live-animation", "none");

    rerender(<DynamicIslandView snapshot={makeSnapshot("spin")} onAction={vi.fn()} />);
    expect(getLiveWrapper()).toHaveAttribute("data-live-animation", "spin");
    expect(getLiveWrapper()).toHaveClass("dynamic-island-icon-spin");

    rerender(<DynamicIslandView snapshot={makeSnapshot("none")} onAction={vi.fn()} />);
    expect(getLiveWrapper()).toHaveAttribute("data-live-animation", "none");
    expect(getLiveWrapper()).not.toHaveClass("dynamic-island-icon-fade");
    expect(getLiveWrapper()).not.toHaveClass("dynamic-island-icon-spin");
  });
});
