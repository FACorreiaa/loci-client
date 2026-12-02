import {
  createContext,
  useContext,
  createSignal,
  createEffect,
  createMemo,
  flush,
  onFlush,
  onSettled,
  Match,
  Show,
  Switch,
} from "solid-js";
import { useNavigate } from "@solidjs/router";
import { getAuthToken, setAuthToken, clearAuthToken, isPersistentSession } from "~/lib/auth/tokens";
import { isDeadSession } from "~/lib/auth/session-failure";
import { onAuthEstablished, onAuthExpired } from "~/lib/auth/auth-events";
import { authAPI } from "~/lib/api";
import { identify, resetIdentity } from "~/lib/analytics";
import { clearFavoritesIdentityCache } from "~/lib/api/favorites";
import { queryClient, queryUtils } from "~/lib/query-client";
import { dropTripCapability } from "~/lib/api/trip-capability-state";
import { unregisterPushDevice } from "~/lib/push/push-client";
import { clearOfflineTripCache } from "~/lib/trip-offline-cache";
import { afterSignInTarget } from "~/lib/auth/after-sign-in";
import type { JSX } from "@solidjs/web";

interface User {
  id: string;
  email: string;
  username?: string;
  firstname?: string;
  lastname?: string;
  age?: number;
  city?: string;
  country?: string;
  about_you?: string;
  display_name?: string;
  profile_image_url?: string;
  is_active: boolean;
  email_verified_at?: string;
  last_login_at?: string;
  theme?: string;
  language?: string;
  role?: string;
  created_at: string;
  updated_at: string;
}

/**
 * What a password submission resulted in.
 *
 * A challenged login is a success for the password step and a non-event for the
 * session: no tokens, no user, nothing stored. The caller must collect a code
 * and call completeMFALogin.
 */
export type LoginOutcome =
  | { mfaRequired: false }
  | { mfaRequired: true; mfaToken: string; email: string };

interface AuthContextType {
  user: () => User | null;
  isAuthenticated: () => boolean;
  isLoading: () => boolean;
  /**
   * True once the initial session-restore attempt has finished, whatever its
   * outcome. Route guards must wait for this before deciding to redirect - the
   * restore is async, so `isAuthenticated()` is transiently false before it.
   */
  authReady: () => boolean;
  /**
   * Set when session restore failed for a reason that is NOT "your session is
   * dead" (server down, network blip, CORS). Tokens are kept in that case and
   * `retryAuth()` can recover.
   */
  authError: () => string | null;
  login: (
    email: string,
    password: string,
    rememberMe?: boolean,
    options?: { isNewUser?: boolean },
  ) => Promise<LoginOutcome>;
  completeMFALogin: (
    mfaToken: string,
    code: string,
    options?: { recoveryCode?: string; rememberMe?: boolean },
  ) => Promise<void>;
  logout: () => Promise<void>;
  updatePassword: (oldPassword: string, newPassword: string) => Promise<void>;
  retryAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

/**
 * Forget everything cached for whoever was signed in a moment ago: the
 * favourites module caches the id it parsed out of the JWT for five minutes,
 * and the QueryClient holds user-scoped lists for longer than that.
 */
function forgetUserScopedData(): void {
  clearFavoritesIdentityCache();
  queryUtils.removeUserData();
  dropTripCapability(queryClient);
}

interface AuthProviderProps {
  children: JSX.Element;
}

const updatePassword = async (oldPassword: string, newPassword: string): Promise<void> => {
  await authAPI.updatePassword(oldPassword, newPassword);
};

export const AuthProvider = (props: AuthProviderProps) => {
  const navigate = useNavigate();
  const [user, setUser] = createSignal<User | null>(null);
  const [isLoading, setIsLoading] = createSignal(true);
  const [authReady, setAuthReady] = createSignal(false);
  const [authError, setAuthError] = createSignal<string | null>(null);

  // The server-provided user id is the stable analytics distinct id. Email and
  // display name are person properties, never event properties.
  const identifyUser = (profile: Pick<User, "id" | "email" | "username" | "display_name">) => {
    if (!profile.id) return;

    const name = profile.display_name || profile.username;
    identify(profile.id, {
      ...(profile.email ? { email: profile.email } : {}),
      ...(name ? { name } : {}),
    });
  };

  // Add a retry function for auth restoration
  const retryAuth = async () => {
    const token = getAuthToken();
    if (!token || user()) return;

    try {
      const userProfile = await authAPI.getCurrentUser();
      setUser(userProfile);
      identifyUser(userProfile);
      setAuthError(null);
    } catch (error) {
      console.error("Auth retry failed:", error);
      if (isDeadSession(error)) {
        clearAuthToken();
        resetIdentity();
        setAuthError(null);
      } else {
        setAuthError("Could not reach the server. Retrying when the connection is back.");
      }
    }
  };

  const loadUserProfile = async () => {
    console.log("AuthProvider: Restoring session by fetching user profile...");
    const userProfile = await authAPI.getCurrentUser();
    console.log("AuthProvider: User profile fetched:", userProfile);
    setUser(userProfile);
    identifyUser(userProfile);
  };

  const restoreSession = async () => {
    console.log("AuthProvider: Initializing authentication state...");

    // PWA Hydration Delay: Wait for storage to be available
    // This prevents race conditions where SSR hydration clears state before client localStorage is accessible
    if (typeof window !== "undefined") {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const token = getAuthToken();
    const useLocalStorage = isPersistentSession();
    console.log("AuthProvider: Token found?", !!token, "Persistent?", useLocalStorage);

    if (!token) {
      console.log("AuthProvider: No token found");
      setUser(null);
      setIsLoading(false);
      setAuthReady(true);
      console.log("AuthProvider: Initialization complete");
      return;
    }

    try {
      await loadUserProfile();
    } catch (error) {
      // The Connect transport is the single refresh authority: its
      // tokenRefreshInterceptor already attempts one token refresh + retry on a
      // 401 before this throws. Doing a SECOND manual refresh here raced that
      // rotation — both paths spent the same refresh token, the loser was
      // rejected (the server deletes the old session on rotation), and the user
      // was logged out mid-navigation.
      //
      // But only an Unauthenticated response means the session is dead. Any
      // other failure - server down, cold start, network blip, CORS - used to
      // land here too and wipe perfectly valid tokens, which is what made
      // "every page refresh signs me out" reproducible. Keep the tokens and let
      // retryAuth() recover.
      console.error("AuthProvider: Session restoration failed:", error);
      if (isDeadSession(error)) {
        clearAuthToken();
        resetIdentity();
        setUser(null);
      } else {
        setUser(null);
        setAuthError("Could not reach the server. Retrying when the connection is back.");
      }
    }

    setIsLoading(false);
    setAuthReady(true);
    console.log("AuthProvider: Initialization complete");
  };

  const retry = () => {
    if (authError() && !user() && getAuthToken()) void retryAuth();
  };

  // Recover from a transient restore failure without making the user re-login:
  // retry when the tab regains focus or the browser comes back online.
  onSettled(() => {
    window.addEventListener("focus", retry);
    window.addEventListener("online", retry);
    return () => {
      window.removeEventListener("focus", retry);
      window.removeEventListener("online", retry);
    };
  });

  const handleStorageChange = async (e: StorageEvent) => {
    if (e.key === "access_token" || e.key === null) {
      const token = getAuthToken();
      if (!token && user()) {
        // Token was cleared in another tab
        resetIdentity();
        // onFlush: a navigation in the same frame holds every write made alongside
        // it until the next route is ready (Solid 2 transitions). The signed-out
        // state must land now, not when the sign-in page finishes loading.
        onFlush(() => setUser(null));
        navigate("/auth/signin");
      } else if (token && !user()) {
        // Token was set in another tab, fetch profile
        try {
          const userProfile = await authAPI.getCurrentUser();
          setUser(userProfile);
          identifyUser(userProfile);
        } catch (error) {
          console.error("Cross-tab session validation failed:", error);
        }
      }
    }
  };

  // Listen for token changes to handle cross-tab authentication
  onSettled(() => {
    window.addEventListener("storage", handleStorageChange);
    // The returned function is the cleanup: it runs when the provider is disposed.
    return () => {
      window.removeEventListener("storage", handleStorageChange);
    };
  });

  // The other half of the session lifecycle. A token can appear without this
  // provider being told: the OAuth mutations call setAuthToken directly and
  // never touch this context, so `user` stayed null, isAuthenticated() stayed
  // false, and routes/index.tsx rendered the landing page to somebody who had
  // just signed up. Only a refresh recovered it, because the restore on
  // first load is the one other path that reads the token and loads the profile.
  //
  // Guarded on `!user()` so it is idempotent: establishSession also calls
  // setAuthToken, and it sets the user itself. The event is delivered a
  // microtask later precisely so that guard is true only when nobody else has
  // claimed the session.
  onSettled(() => {
    const off = onAuthEstablished(() => {
      if (user() || !getAuthToken()) return;
      void (async () => {
        try {
          const userProfile = await authAPI.getCurrentUser();
          setUser(userProfile);
          identifyUser(userProfile);
          setAuthError(null);
          setAuthReady(true);
        } catch (error) {
          // Not fatal and not a reason to clear the token: the token was just
          // issued, so a failure here is the profile call, not the session.
          // retryAuth() and the focus/online listeners recover it.
          console.error("AuthProvider: profile load after sign-in failed:", error);
        } finally {
          setIsLoading(false);
        }
      })();
    });
    return () => {
      off();
    };
  });

  // Soft logout: the Connect transport signals this when a token refresh has
  // genuinely failed. Clear in-memory state and navigate via the router (no
  // full page reload) so we don't drop session/streaming state mid-flow.
  onSettled(() => {
    const off = onAuthExpired(() => {
      clearAuthToken();
      resetIdentity();
      forgetUserScopedData();
      // Lands before the navigation below rather than being held with it.
      onFlush(() => {
        setUser(null);
        setIsLoading(false);
      });
      if (typeof window !== "undefined" && !window.location.pathname.includes("/auth/")) {
        const returnTo = window.location.pathname + window.location.search;
        sessionStorage.setItem("auth_return_to", returnTo);
        navigate(`/auth/signin?returnTo=${encodeURIComponent(returnTo)}`);
      }
    });
    return () => {
      off();
    };
  });

  // Restore the session once, on first load. Registered after the listeners
  // above so an expiry or a sign-in raised during the restore is not missed.
  onSettled(() => {
    void restoreSession();
  });

  // establishSession stores the tokens, sets the user, and navigates. Shared by
  // the plain login and the MFA-completed login so there is one definition of
  // what "signed in" means, reached only once a token actually exists.
  const establishSession = (
    response: {
      access_token: string;
      refresh_token: string;
      user_id: string;
      username: string;
      email: string;
    },
    fallbackEmail: string,
    rememberMe: boolean,
    isNewUser = false,
  ): void => {
    const { access_token, refresh_token, user_id, username, email: userEmail } = response;
    setAuthToken(access_token, rememberMe, refresh_token);
    // Anything cached before a token existed was fetched as nobody. Drop it, or
    // the empty favourites list from the signed-out page stays "fresh" here.
    forgetUserScopedData();

    // Build display name with proper fallbacks
    const displayName = username || userEmail?.split("@")[0] || fallbackEmail.split("@")[0];

    // Tie subsequent events and errors to the server-issued stable user id.
    identifyUser({
      id: user_id,
      email: userEmail || fallbackEmail,
      username,
      display_name: displayName,
    });

    setUser({
      id: user_id || "",
      email: userEmail || fallbackEmail,
      username: username || "",
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      role: "user",
      firstname: "",
      lastname: "",
      display_name: displayName,
    });

    setIsLoading(false);
    setAuthError(null);
    setAuthReady(true);
    // Writes are staged until the next flush, and setAuthToken above already
    // queued the auth-established event on an earlier microtask than that
    // flush. Without this the subscriber's `user()` guard still reads null and
    // fetches the profile a second time for the session established here.
    flush();

    const stored = typeof window !== "undefined" ? sessionStorage.getItem("auth_return_to") : null;
    if (stored) sessionStorage.removeItem("auth_return_to");
    // Where the user was headed (home when nowhere); a brand-new account sees
    // the trip questionnaire once on the way there.
    void afterSignInTarget({ userId: user_id, isNewUser, returnTo: stored }).then((target) =>
      navigate(target),
    );
  };

  const login = async (
    email: string,
    password: string,
    rememberMe: boolean = false,
    options: { isNewUser?: boolean } = {},
  ): Promise<LoginOutcome> => {
    setIsLoading(true);
    try {
      // Authenticate with server and get access token
      const response = await authAPI.login(email, password);

      // A user with two-factor auth gets no tokens here. Nothing about the
      // session changes until the second factor is verified — the caller is
      // expected to collect a code and call completeMFALogin.
      if (response.mfa_required) {
        setIsLoading(false);
        return { mfaRequired: true, mfaToken: response.mfa_token, email: response.email || email };
      }

      establishSession(response, email, rememberMe, options.isNewUser ?? false);
      return { mfaRequired: false };
    } catch (error) {
      console.error("AuthProvider: Login failed:", error);
      setIsLoading(false);
      throw error;
    }
  };

  // completeMFALogin finishes a challenged login with a TOTP or recovery code.
  const completeMFALogin = async (
    mfaToken: string,
    code: string,
    options: { recoveryCode?: string; rememberMe?: boolean } = {},
  ): Promise<void> => {
    setIsLoading(true);
    try {
      const response = await authAPI.verifyMFA(mfaToken, code, options.recoveryCode);
      establishSession(response, response.email, options.rememberMe ?? false);
    } catch (error) {
      setIsLoading(false);
      throw error;
    }
  };

  const logout = async (): Promise<void> => {
    setIsLoading(true);
    try {
      // Stop this device getting the account's pushes, while the token still
      // authenticates the call. Bounded and never throws (push-client.ts), so
      // it cannot hold up or break signing out.
      await unregisterPushDevice();
      // Call server logout endpoint to invalidate session
      await authAPI.logout();
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      // Clear local authentication state
      clearAuthToken();
      // Stop attributing events to someone who has left, so the next user on
      // this browser is not merged into their session.
      resetIdentity();
      forgetUserScopedData();
      // Offline trips are per account, but a deliberate sign-out should leave
      // nothing of this account's trips on the machine.
      clearOfflineTripCache();
      // Lands before the navigation below rather than being held with it, so
      // the UI does not show the user as signed in while sign-in loads.
      onFlush(() => {
        setUser(null);
        setIsLoading(false);
        setAuthError(null);
        setAuthReady(true);
      });
      navigate("/auth/signin");
    }
  };

  const isAuthenticated = () => !!user();

  const authValue: AuthContextType = {
    user,
    isAuthenticated,
    isLoading,
    authReady,
    authError,
    login,
    completeMFALogin,
    logout,
    updatePassword,
    retryAuth,
  };

  return <AuthContext value={authValue}>{props.children}</AuthContext>;
};

// Protected Route Component
interface ProtectedRouteProps {
  children: JSX.Element;
  fallback?: JSX.Element;
}

export const ProtectedRoute = (props: ProtectedRouteProps) => {
  const { isAuthenticated, isLoading, authReady } = useAuth();
  const navigate = useNavigate();

  // authReady - not isLoading - is the signal that the restore attempt is
  // over. Redirecting on isLoading alone bounced logged-in users mid-restore.
  // A memo, so the effect below runs only when the decision flips.
  const mustSignIn = createMemo(() => authReady() && !isLoading() && !isAuthenticated());

  createEffect(
    () => mustSignIn(),
    (redirect) => {
      if (!redirect) return;
      // Remember where they were so sign-in can send them back instead of
      // dumping them on the dashboard (e.g. opening a saved itinerary).
      if (typeof window !== "undefined" && !window.location.pathname.includes("/auth/")) {
        sessionStorage.setItem("auth_return_to", window.location.pathname + window.location.search);
      }
      navigate("/auth/signin", { replace: true });
    },
  );

  // Reactive branches, not early returns: a Solid component body runs once,
  // so an `if` here decided the page on its first render. A direct load (a
  // bookmark, a toast link, a redirect) renders before the session restore
  // finishes, and the spinner never gave way to the page.
  return (
    <Switch fallback={props.children}>
      <Match when={isLoading() || !authReady()}>
        <AuthSpinner />
      </Match>
      <Match when={!isAuthenticated()}>
        {props.fallback || (
          <div class="min-h-screen flex items-center justify-center">
            <div class="text-center">
              <h2 class="text-xl font-semibold text-foreground mb-2">Access Denied</h2>
              <p class="text-muted-foreground">You need to be logged in to access this page.</p>
            </div>
          </div>
        )}
      </Match>
    </Switch>
  );
};

function AuthSpinner() {
  return (
    <div class="min-h-screen flex items-center justify-center">
      <div class="animate-spin rounded-full h-12 w-12 border-b-2 border-primary" />
    </div>
  );
}

// Public Route Component (redirects authenticated users)
interface PublicRouteProps {
  children: JSX.Element;
  redirectTo?: string;
}

export const PublicRoute = (props: PublicRouteProps) => {
  const { isAuthenticated, isLoading, authReady } = useAuth();
  const navigate = useNavigate();

  // Undefined while there is nothing to redirect to; a memo, so the effect
  // below runs only when the target changes.
  const redirectTarget = createMemo(() =>
    authReady() && !isLoading() && isAuthenticated() ? props.redirectTo || "/" : undefined,
  );

  createEffect(
    () => redirectTarget(),
    (target) => {
      if (target) navigate(target);
    },
  );

  // Reactive for the same reason as ProtectedRoute.
  return (
    <Show when={!isLoading() && authReady()} fallback={<AuthSpinner />}>
      {props.children}
    </Show>
  );
};
