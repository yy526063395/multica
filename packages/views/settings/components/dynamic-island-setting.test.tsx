import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopDynamicIslandSetting } from "./dynamic-island-setting";

vi.mock("../../i18n", () => ({
  useT: () => ({
    t: (selector: (s: Record<string, unknown>) => unknown) => {
      const parts: string[] = [];
      const proxy: unknown = new Proxy(
        {},
        {
          get: (_target, prop) => {
            if (typeof prop === "string") parts.push(prop);
            return proxy;
          },
        },
      );
      selector(proxy as Record<string, unknown>);
      return parts.join(".");
    },
  }),
}));

describe("DesktopDynamicIslandSetting", () => {
  afterEach(() => {
    cleanup();
    delete (globalThis as Record<string, unknown>).desktopAPI;
  });

  it("renders nothing when desktop Dynamic Island bridge is unavailable", () => {
    const { container } = render(<DesktopDynamicIslandSetting />);
    expect(container.firstChild).toBeNull();
  });

  it("renders toggle and preview actions on desktop and forwards IPC calls", async () => {
    const getPreferences = vi.fn().mockResolvedValue({ enabled: true });
    const setEnabled = vi.fn().mockResolvedValue({ enabled: false });
    const preview = vi.fn().mockResolvedValue(undefined);
    (globalThis as Record<string, unknown>).desktopAPI = {
      dynamicIsland: { getPreferences, setEnabled, preview },
    };

    render(<DesktopDynamicIslandSetting />);

    await waitFor(() => {
      expect(getPreferences).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: "desktop.dynamic_island.preview_attention" }));
    expect(preview).toHaveBeenCalledWith("needs_attention");

    fireEvent.click(screen.getByRole("button", { name: "desktop.dynamic_island.preview_completed" }));
    expect(preview).toHaveBeenCalledWith("completed");

    const toggle = screen.getByRole("switch", { name: "desktop.dynamic_island.title" });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(setEnabled).toHaveBeenCalledWith(false);
    });
  });
});
