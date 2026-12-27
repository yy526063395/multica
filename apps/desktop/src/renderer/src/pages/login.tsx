import { LoginPage } from "@multica/views/auth";
import { useAuthStore } from "@multica/core/auth";
import { DragStrip } from "@multica/views/platform";
import { MulticaIcon } from "@multica/ui/components/common/multica-icon";

export function DesktopLoginPage() {
  const runtimeConfig = window.desktopAPI?.runtimeConfig;
  let localLogin = false;
  if (runtimeConfig?.ok) {
    try {
      const url = new URL(runtimeConfig.config.apiUrl);
      localLogin = ["http:", "https:"].includes(url.protocol) &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    } catch {
      // Invalid or remote servers keep the normal verification flow.
    }
  }
  const handleEmailLogin = async (email: string) => {
    const auth = useAuthStore.getState();
    await auth.sendCode(email.trim());
    await auth.verifyCode(email.trim(), "88888888");
  };

  const handleGoogleLogin = () => {
    // Ask main to mint a one-time nonce and open the web login page in the
    // default browser. The deep-link callback is accepted only with that nonce.
    void window.desktopAPI.startBrowserLogin();
  };
  // This window cannot use passkeys, so a sign-in that needs one continues in
  // the browser. Saying it is a passkey sign-in keeps the browser from handing
  // back a session it already has for what may be another account.
  const handlePasskeyLogin = () => {
    void window.desktopAPI.startBrowserLogin({ method: "passkey" });
  };

  return (
    <div className="flex h-screen flex-col">
      <DragStrip />
      <LoginPage
        logo={<MulticaIcon mode="intro" size={48} />}
        onSuccess={() => {
          // Auth store update triggers AppContent re-render → shows DesktopShell.
          // Initial workspace navigation happens in routes.tsx via IndexRedirect.
        }}
        onEmailLogin={localLogin ? handleEmailLogin : undefined}
        onGoogleLogin={localLogin ? undefined : handleGoogleLogin}
        onBrowserLogin={localLogin ? undefined : handlePasskeyLogin}
      />
    </div>
  );
}
