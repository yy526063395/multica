import type { LocaleAdapter, SupportedLocale } from "@multica/core/i18n";

export const DESKTOP_LOCALE_STORAGE_KEY = "multica-locale";
const STORAGE_KEY = DESKTOP_LOCALE_STORAGE_KEY;

// Desktop adapter:
//   - User choice: localStorage (set by Settings switcher).
//   - System preference: locale main injected via additionalArguments
//     (read from preload, exposed on window.desktopAPI.systemLocale).
//   - Persist: localStorage. The Settings switcher additionally PATCHes
//     /api/me when logged in so user.language follows the user across devices.
export function createDesktopLocaleAdapter(systemLocale: string): LocaleAdapter {
  return {
    getUserChoice() {
      try {
        return window.localStorage.getItem(STORAGE_KEY);
      } catch {
        return null;
      }
    },
    getSystemPreferences() {
      return systemLocale ? [systemLocale] : [];
    },
    persist(locale: SupportedLocale) {
      window.desktopAPI?.setLocale?.(locale);
      try {
        window.localStorage.setItem(STORAGE_KEY, locale);
      } catch {
        // Best-effort
      }
    },
  };
}
