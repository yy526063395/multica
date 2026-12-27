import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

// The shared page is covered in packages/views; here only what Desktop
// passes it matters.
const loginPageProps = vi.hoisted(() => ({
  current: null as null | {
    onGoogleLogin?: () => void;
    onBrowserLogin?: () => void;
    onEmailLogin?: (email: string) => Promise<void>;
  },
}));
vi.mock("@multica/views/auth", () => ({
  LoginPage: (props: NonNullable<typeof loginPageProps.current>) => {
    loginPageProps.current = props;
    return null;
  },
}));
vi.mock("@multica/views/platform", () => ({ DragStrip: () => null }));
vi.mock("@multica/ui/components/common/multica-icon", () => ({ MulticaIcon: () => null }));

const auth = vi.hoisted(() => ({ sendCode: vi.fn(), verifyCode: vi.fn() }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: { getState: () => auth } }));

import { DesktopLoginPage } from "./login";

describe("DesktopLoginPage", () => {
  const startBrowserLogin = vi.fn();

  beforeEach(() => {
    startBrowserLogin.mockReset().mockResolvedValue({ ok: true });
    auth.sendCode.mockReset().mockResolvedValue(undefined);
    auth.verifyCode.mockReset().mockResolvedValue({ id: "local-user" });
    Object.defineProperty(window, "desktopAPI", {
      configurable: true,
      value: { startBrowserLogin },
    });
    render(<DesktopLoginPage />);
  });

  it("opens the browser for a Google sign-in without naming a method", () => {
    loginPageProps.current?.onGoogleLogin?.();

    expect(startBrowserLogin).toHaveBeenCalledTimes(1);
    expect(startBrowserLogin).toHaveBeenCalledWith();
  });

  it.each(["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"])(
    "automatically signs in with the eight-digit code only for local API %s",
    async (apiUrl) => {
      window.desktopAPI.runtimeConfig = { ok: true, config: { apiUrl } } as never;
      render(<DesktopLoginPage />);
      expect(loginPageProps.current?.onGoogleLogin).toBeUndefined();
      expect(loginPageProps.current?.onBrowserLogin).toBeUndefined();
      await loginPageProps.current?.onEmailLogin?.(" localtest@example.com ");
      expect(auth.sendCode).toHaveBeenCalledExactlyOnceWith("localtest@example.com");
      expect(auth.verifyCode).toHaveBeenCalledExactlyOnceWith("localtest@example.com", "88888888");
    },
  );

  it.each(["https://api.multica.ai", "http://116.62.37.15:8080", "http://localhost.example.com", "invalid"])(
    "does not enable fixed-code login for a remote or invalid API %s",
    (apiUrl) => {
      window.desktopAPI.runtimeConfig = { ok: true, config: { apiUrl } } as never;
      render(<DesktopLoginPage />);
      expect(loginPageProps.current?.onEmailLogin).toBeUndefined();
      expect(loginPageProps.current?.onGoogleLogin).toBeDefined();
    },
  );

  // The browser may already be signed in to another account than the passkey
  // the person means to use, so it has to know this sign-in is one by passkey.
  it("says so when the sign-in that continues in the browser needs a passkey", () => {
    loginPageProps.current?.onBrowserLogin?.();

    expect(startBrowserLogin).toHaveBeenCalledTimes(1);
    expect(startBrowserLogin).toHaveBeenCalledWith({ method: "passkey" });
  });
});
