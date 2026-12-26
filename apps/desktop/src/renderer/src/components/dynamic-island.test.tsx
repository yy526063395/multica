import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DynamicIslandSnapshot } from "../../../shared/dynamic-island";
import { DynamicIslandView } from "./dynamic-island";

vi.mock("@multica/core/appearance", () => ({
  useReducedMotion: () => true,
}));

vi.mock("@multica/views/i18n", () => ({
  useT: () => ({
    t: (selector: (s: Record<string, unknown>) => unknown, vars?: Record<string, unknown>) => {
      const proxy = (prefix: string): unknown =>
        new Proxy(
          {},
          {
            get: (_target, prop) => {
              if (typeof prop !== "string") return "";
              const next = prefix ? `${prefix}.${prop}` : prop;
              if (vars) {
                return `${next}:${JSON.stringify(vars)}`;
              }
              return proxy(next);
            },
          },
        );
      // Simple lookup map for readable assertions
      const map: Record<string, string> = {
        "desktop.dynamic_island.region_label": "Desktop Dynamic Island",
        "desktop.dynamic_island.kind.needs_attention": "Needs attention",
        "desktop.dynamic_island.kind.completed": "Completed",
        "desktop.dynamic_island.reasons.question": "Waiting for your answer",
        "desktop.dynamic_island.reasons.issue_done": "Issue completed",
        "desktop.dynamic_island.actions.open_attention": "Respond now",
        "desktop.dynamic_island.actions.open_completed": "View result",
        "desktop.dynamic_island.actions.collapse": "Collapse",
        "desktop.dynamic_island.actions.expand": "Expand details",
        "desktop.dynamic_island.actions.dismiss": "Dismiss reminder",
        "desktop.dynamic_island.actions.dismiss_all": "Clear all",
        "desktop.dynamic_island.actions.previous": "Previous reminder",
        "desktop.dynamic_island.actions.next": "Next reminder",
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
      body: "Need confirmation on placement",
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
  activeIndex: 0,
  mode: "expanded",
};

describe("DynamicIslandView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders expanded needs_attention card with primary action, dismiss, and queue controls", () => {
    const onAction = vi.fn();
    render(<DynamicIslandView snapshot={BASE_SNAPSHOT} onAction={onAction} />);

    expect(screen.getByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByText("Waiting for your answer")).toBeInTheDocument();
    expect(screen.getByText("DION-9")).toBeInTheDocument();
    expect(screen.getByText("Add desktop dynamic island")).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Respond now" }));
    expect(onAction).toHaveBeenCalledWith({ type: "open", itemId: "item-1" });

    fireEvent.click(screen.getByRole("button", { name: "Next reminder" }));
    expect(onAction).toHaveBeenCalledWith({ type: "select", index: 1 });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss reminder" }));
    expect(onAction).toHaveBeenCalledWith({ type: "dismiss", itemId: "item-1" });
  });

  it("renders compact pill and expands on click", () => {
    const onAction = vi.fn();
    render(
      <DynamicIslandView
        snapshot={{ ...BASE_SNAPSHOT, activeIndex: 1, mode: "compact" }}
        onAction={onAction}
      />,
    );

    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("DION-8")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Expand details" }));
    expect(onAction).toHaveBeenCalledWith({ type: "set_expanded", expanded: true });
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

    // Pointer move inside capsule without a preceding pointerenter still restores hover once
    fireEvent.pointerMove(capsule);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: true });

    // Repeated moves while already hovering do not spam IPC
    fireEvent.pointerMove(capsule);
    expect(onAction).toHaveBeenCalledTimes(1);

    fireEvent.pointerLeave(capsule);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: false });

    // Re-entering emits hovering: true again
    fireEvent.pointerEnter(capsule);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: true });
  });

  it("resets local hover cache when queue empties so future reminders re-emit set_hover(true)", () => {
    const onAction = vi.fn();
    const { container, rerender } = render(
      <DynamicIslandView snapshot={BASE_SNAPSHOT} onAction={onAction} />,
    );

    const capsule = container.querySelector('[data-slot="dynamic-island"]') as HTMLElement;
    fireEvent.pointerEnter(capsule);
    expect(onAction).toHaveBeenLastCalledWith({ type: "set_hover", hovering: true });

    // Queue empties (island unmounts without pointerleave)
    rerender(
      <DynamicIslandView
        snapshot={{ items: [], activeIndex: 0, mode: "compact" }}
        onAction={onAction}
      />,
    );

    onAction.mockClear();
    rerender(<DynamicIslandView snapshot={BASE_SNAPSHOT} onAction={onAction} />);
    const nextCapsule = container.querySelector('[data-slot="dynamic-island"]') as HTMLElement;
    fireEvent.pointerEnter(nextCapsule);
    expect(onAction).toHaveBeenCalledWith({ type: "set_hover", hovering: true });
  });

  it("renders nothing when queue is empty", () => {
    const { container } = render(
      <DynamicIslandView
        snapshot={{ items: [], activeIndex: 0, mode: "compact" }}
        onAction={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
