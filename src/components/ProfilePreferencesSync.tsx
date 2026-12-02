import { createEffect, createMemo, onCleanup, untrack } from "solid-js";
import { useAuth } from "~/contexts/AuthContext";
import { applyProfileLanguage, useLanguage } from "~/contexts/LanguageContext";
import { applyProfileTheme, toProfileThemeValue, useTheme } from "~/contexts/ThemeContext";
import { useUpdateProfileMutation, useUserProfileQuery } from "~/lib/api/user";

/**
 * Syncs theme and language preferences between profile API, local storage, and UI context.
 */
export default function ProfilePreferencesSync() {
  const auth = useAuth();
  const theme = useTheme();
  const language = useLanguage();
  const profileQuery = useUserProfileQuery();
  const updateProfile = useUpdateProfileMutation();

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let skipNextThemePersist = false;
  let skipNextLanguagePersist = false;

  onCleanup(() => {
    if (saveTimer) clearTimeout(saveTimer);
  });

  // Memos, so a refetch that returns the same value does not re-apply it:
  // effects never compare, and the query result notifies on every fetch.
  const profileTheme = createMemo(() => profileQuery.data?.theme);
  const profileLanguage = createMemo(() => profileQuery.data?.language);

  // The three effects below are created in this order on purpose. Applies run
  // in creation order within a flush, and a write made in an apply is picked
  // up by the same flush's continuation: the first two raise their skip flag
  // and write the theme/language, and the third (re-run by that write, or
  // running its own first pass right after them) consumes the flags.
  createEffect(
    // Auth is read untracked on purpose: it gates the apply at the moment the
    // profile value changes, and must not re-apply a stale profile theme over
    // a newer local choice just because the session flag flipped.
    () => [profileTheme(), untrack(() => auth.isAuthenticated())] as const,
    ([nextTheme, authenticated]) => {
      if (!authenticated || !nextTheme) return;

      skipNextThemePersist = true;
      applyProfileTheme(nextTheme, theme.applyThemePreference);
    },
  );

  createEffect(
    // Untracked for the same reason as the theme effect above.
    () => [profileLanguage(), untrack(() => auth.isAuthenticated())] as const,
    ([nextLanguage, authenticated]) => {
      if (!authenticated || !nextLanguage) return;

      skipNextLanguagePersist = true;
      applyProfileLanguage(nextLanguage, language.applyLanguage);
    },
  );

  createEffect(
    () =>
      [
        theme.designTheme(),
        theme.colorMode(),
        language.language(),
        auth.isAuthenticated(),
      ] as const,
    ([, , , authenticated]) => {
      if (!authenticated) return;

      const skipTheme = skipNextThemePersist;
      const skipLanguage = skipNextLanguagePersist;
      skipNextThemePersist = false;
      skipNextLanguagePersist = false;

      if (skipTheme && skipLanguage) return;

      if (saveTimer) clearTimeout(saveTimer);

      // The timer body runs outside the effect, so it reads the then-current
      // theme, language and profile rather than the values of this run.
      saveTimer = setTimeout(() => {
        const updates: { theme?: string; language?: string } = {};

        if (!skipTheme) {
          const nextTheme = toProfileThemeValue(theme.getThemePreference);
          if (profileQuery.data?.theme !== nextTheme) {
            updates.theme = nextTheme;
          }
        }

        if (!skipLanguage) {
          const nextLanguage = language.language();
          if (profileQuery.data?.language !== nextLanguage) {
            updates.language = nextLanguage;
          }
        }

        if (Object.keys(updates).length > 0) {
          // A failed save surfaces through the mutation's own error state.
          updateProfile.mutate(updates).catch(() => {});
        }
      }, 500);
    },
  );

  return null;
}
