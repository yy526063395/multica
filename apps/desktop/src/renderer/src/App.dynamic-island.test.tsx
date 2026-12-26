import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPEARANCE_STORAGE_KEY,
  useAppearanceStore,
} from "@multica/core/appearance";
import App from "./App";
import { DESKTOP_LOCALE_STORAGE_KEY } from "./platform/i18n-adapter";
import type { DynamicIslandSnapshot } from "../../shared/dynamic-island";

describe("DynamicIslandRoot live locale and appearance sync", () => {
  let appLocaleHandler: ((locale: string) => void) | null = null;
  let systemLocaleHandler: ((locale: string) => void) | null = null;
  let stateHandler: ((snapshot: DynamicIslandSnapshot) => void) | null = null;

  beforeEach(() => {
    appLocaleHandler = null;
    systemLocaleHandler = null;
    stateHandler = null;
    window.localStorage.clear();

    const snapshot: DynamicIslandSnapshot = {
      items: [
        {
          slug: "dione-dhju",
          itemId: "item-1",
          issueKey: "issue-1",
          issueIdentifier: "DION-9",
          kind: "needs_attention",
          reason: "question",
          title: "Dynamic island check",
          body: "",
          createdAt: "2026-12-26T03:00:00Z",
        },
      ],
      activeIndex: 0,
      mode: "expanded",
    };

    (window as unknown as { desktopAPI: unknown }).desktopAPI = {
      appInfo: { version: "0.17.0", os: "windows" },
      systemLocale: "en",
      runtimeConfig: { ok: true, config: { apiUrl: "http://localhost:8080", wsUrl: "ws://localhost:8080/ws" } },
      windowContext: { kind: "island" },
      onAppLocaleChanged: (cb: (locale: string) => void) => {
        appLocaleHandler = cb;
        return () => {
          appLocaleHandler = null;
        };
      },
      onSystemLocaleChanged: (cb: (locale: string) => void) => {
        systemLocaleHandler = cb;
        return () => {
          systemLocaleHandler = null;
        };
      },
      dynamicIsland: {
        getState: vi.fn().mockResolvedValue(snapshot),
        onStateChanged: (cb: (next: DynamicIslandSnapshot) => void) => {
          stateHandler = cb;
          return () => {
            stateHandler = null;
          };
        },
        sendAction: vi.fn(),
        getPreferences: vi.fn().mockResolvedValue({ enabled: true }),
        setEnabled: vi.fn().mockResolvedValue({ enabled: true }),
        preview: vi.fn().mockResolvedValue(undefined),
      },
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as { desktopAPI?: unknown }).desktopAPI;
  });

  it("updates rendered copy on app/system/storage locale changes and rehydrates appearance store on storage event", async () => {
    const rehydrateSpy = vi.spyOn(useAppearanceStore.persist, "rehydrate");

    render(<App />);
    expect(await screen.findByText("Needs attention")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(stateHandler).not.toBeNull();

    // Switching app locale in main broadcasts locale:app-changed to island window
    act(() => {
      appLocaleHandler?.("zh-Hans");
    });
    expect(await screen.findByText("需要介入")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("zh-CN");

    // OS system locale change applies when no explicit user choice is saved
    act(() => {
      systemLocaleHandler?.("ja");
    });
    expect(await screen.findByText("対応が必要")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("ja-JP");

    // Explicit locale written to shared localStorage also syncs via storage event
    window.localStorage.setItem(DESKTOP_LOCALE_STORAGE_KEY, "en");
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: DESKTOP_LOCALE_STORAGE_KEY }),
      );
    });
    expect(await screen.findByText("Needs attention")).toBeInTheDocument();

    // Cross-window Appearance change (e.g. Reduce motion toggle) rehydrates store
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: APPEARANCE_STORAGE_KEY }),
      );
    });
    expect(rehydrateSpy).toHaveBeenCalledTimes(1);
  });
});
