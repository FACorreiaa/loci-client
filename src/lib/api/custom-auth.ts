// Connect RPC custom authentication (OAuth and Phone) using plain Connect client with Solid Query
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { createClient } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { CustomAuthService } from "@buf/loci_loci-proto.bufbuild_es/loci/custom_auth/custom_auth_pb.js";
import {
  GetOAuthURLRequestSchema,
  OAuthCallbackRequestSchema,
  SendPhoneVerificationRequestSchema,
  VerifyPhoneRequestSchema,
  OAuthProvider,
} from "@buf/loci_loci-proto.bufbuild_es/loci/custom_auth/custom_auth_pb.js";
import { isOAuthReply } from "../auth/oauth-origins";
import { setAuthToken } from "../auth/tokens";
import { queryKeys } from "./shared";
import { clearInvite, pendingInviteCode } from "../invite";
import { transport } from "../connect-transport";
import { identify } from "../analytics";

// Create the custom auth service client
const customAuthClient = createClient(CustomAuthService, transport);

// OAuth state storage for CSRF protection
let oauthStateStore: Record<string, string> = {};

// OAuth and phone providers return the server-issued user id. Keep PII on the
// person profile rather than adding it to authentication events.
// Count a signup at the moment one actually happens.
//
// signup_completed had exactly one call site — AuthContext.register — and
// nothing called that. So no signup was being counted on any path: password
// registration goes through useRegisterMutation, and OAuth through these
// mutations, and neither fired it. The strangers count that gates release
// decisions was measuring zero because nothing reported.
//
// isNewUser comes from the server, which is the only thing that can tell a
// first sign-in from a returning one, and it was already on the response and
// ignored.
import { capture } from "~/lib/analytics";

function captureIfNewUser(method: "google" | "apple", isNewUser: boolean) {
  if (!isNewUser) return;
  capture("signup_completed", { method });
}

function identifyAuthenticatedUser(user: { userId?: string; email?: string; username?: string }) {
  if (!user.userId) return;

  identify(user.userId, {
    ...(user.email ? { email: user.email } : {}),
    ...(user.username ? { name: user.username } : {}),
  });
}

/**
 * Opens a popup window for OAuth authentication
 */
function openOAuthPopup(url: string, title: string): Window | null {
  const width = 500;
  const height = 600;
  const left = window.screenX + (window.outerWidth - width) / 2;
  const top = window.screenY + (window.outerHeight - height) / 2;

  return window.open(url, title, `width=${width},height=${height},left=${left},top=${top},popup=1`);
}

/**
 * Waits for OAuth callback message from popup window
 */
function waitForOAuthCallback(
  popup: Window | null,
  _: string,
): Promise<{ code: string; state: string }> {
  return new Promise((resolve, reject) => {
    if (!popup) {
      reject(new Error("Failed to open popup window"));
      return;
    }

    const checkClosed = setInterval(() => {
      if (popup.closed) {
        clearInterval(checkClosed);
        reject(new Error("Authentication cancelled"));
      }
    }, 500);

    const handleMessage = (event: MessageEvent) => {
      if (!isOAuthReply(event, popup, window.location.origin)) return;

      window.removeEventListener("message", handleMessage);
      clearInterval(checkClosed);
      popup.close();

      if (event.data.error) {
        reject(new Error(event.data.error));
        return;
      }

      resolve({
        code: event.data.code,
        state: event.data.state,
      });
    };

    window.addEventListener("message", handleMessage);
  });
}

// ================
// GOOGLE LOGIN
// ================

export const useGoogleLoginMutation = () => {
  const queryClient = useQueryClient();

  return useMutation(() => ({
    mutationFn: async () => {
      // Step 1: Get OAuth URL from server.
      //
      // redirectUri does NOT choose where the provider sends the browser: goth
      // fixes that per provider from the server's OAUTH_CALLBACK_URL, and the
      // provider only honours a URI registered with it. The server passes this
      // value through as the OAuth `state` instead. Kept in sync with the real
      // callback route anyway, so it is not a lie in a request log.
      const redirectUri = `${window.location.origin}/auth/oauth/google/callback`;

      const request = create(GetOAuthURLRequestSchema, {
        provider: OAuthProvider.OAUTH_PROVIDER_GOOGLE,
        redirectUri,
      });

      const urlResponse = await customAuthClient.getOAuthURL(request);
      oauthStateStore["google"] = urlResponse.state;

      // Step 2: Open popup and wait for callback
      const popup = openOAuthPopup(urlResponse.authUrl, "Sign in with Google");
      const { code } = await waitForOAuthCallback(popup, "google");

      // Step 3: Exchange code for tokens
      const callbackRequest = create(OAuthCallbackRequestSchema, {
        provider: OAuthProvider.OAUTH_PROVIDER_GOOGLE,
        code,
        state: oauthStateStore["google"],
        // Used only if this sign-in creates the account.
        inviteCode: pendingInviteCode(),
      });

      const response = await customAuthClient.oAuthCallback(callbackRequest);
      clearInvite();

      // Store tokens, then link the anonymous browser session to the stable id.
      // setAuthToken also announces the new session, which is what makes the UI
      // reflect it without a refresh.
      setAuthToken(response.accessToken, true, response.refreshToken);
      identifyAuthenticatedUser(response);
      captureIfNewUser("google", response.isNewUser);

      return {
        userId: response.userId,
        email: response.email,
        username: response.username,
        isNewUser: response.isNewUser,
      };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  }));
};

// ================
// APPLE LOGIN
// ================

export const useAppleLoginMutation = () => {
  const queryClient = useQueryClient();

  return useMutation(() => ({
    mutationFn: async () => {
      // See the note on the Google flow: this does not pick the redirect.
      const redirectUri = `${window.location.origin}/auth/oauth/apple/callback`;

      const request = create(GetOAuthURLRequestSchema, {
        provider: OAuthProvider.OAUTH_PROVIDER_APPLE,
        redirectUri,
      });

      const urlResponse = await customAuthClient.getOAuthURL(request);
      oauthStateStore["apple"] = urlResponse.state;

      const popup = openOAuthPopup(urlResponse.authUrl, "Sign in with Apple");
      const { code } = await waitForOAuthCallback(popup, "apple");

      const callbackRequest = create(OAuthCallbackRequestSchema, {
        provider: OAuthProvider.OAUTH_PROVIDER_APPLE,
        code,
        state: oauthStateStore["apple"],
        inviteCode: pendingInviteCode(),
      });

      const response = await customAuthClient.oAuthCallback(callbackRequest);
      clearInvite();

      setAuthToken(response.accessToken, true, response.refreshToken);
      identifyAuthenticatedUser(response);
      captureIfNewUser("apple", response.isNewUser);

      return {
        userId: response.userId,
        email: response.email,
        username: response.username,
        isNewUser: response.isNewUser,
      };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  }));
};

// ================
// PHONE LOGIN
// ================

/**
 * Hook to send SMS verification code
 */
export const useSendPhoneVerificationMutation = () => {
  return useMutation(() => ({
    mutationFn: async ({ phoneNumber }: { phoneNumber: string }) => {
      const request = create(SendPhoneVerificationRequestSchema, {
        phoneNumber,
      });

      const response = await customAuthClient.sendPhoneVerification(request);

      return {
        success: response.success,
        message: response.message,
      };
    },
  }));
};

/**
 * Hook to verify phone code and authenticate
 */
export const useVerifyPhoneMutation = () => {
  const queryClient = useQueryClient();

  return useMutation(() => ({
    mutationFn: async ({ phoneNumber, code }: { phoneNumber: string; code: string }) => {
      const request = create(VerifyPhoneRequestSchema, {
        phoneNumber,
        code,
      });

      const response = await customAuthClient.verifyPhone(request);

      // Store tokens, then identify with the server-issued stable user id.
      setAuthToken(response.accessToken, true, response.refreshToken);
      identifyAuthenticatedUser(response);
      if (response.isNewUser) {
        capture("signup_completed", { method: "phone" });
      }

      return {
        userId: response.userId,
        isNewUser: response.isNewUser,
      };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.session });
    },
  }));
};
