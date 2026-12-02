// SignIn.tsx
import { Button } from "~/ui/button";
import { TextField, TextFieldRoot } from "~/ui/textfield";
import { Label } from "~/ui/label";
import { Checkbox, CheckboxControl, CheckboxLabel } from "~/ui/checkbox";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { Component, createSignal, Show, onFlush } from "solid-js";
import { Eye } from "~/ui/icons";
import { EyeClosed } from "~/ui/icons";
import AuthLayout from "~/components/layout/Auth";
import { useAuth } from "~/contexts/AuthContext";
import { useGoogleLoginMutation, useAppleLoginMutation } from "~/lib/api/custom-auth";
import { type AuthErrorField, describeAuthError } from "~/lib/auth/auth-errors";
import { afterSignInTarget } from "~/lib/auth/after-sign-in";

interface FormData {
  email: string;
  password: string;
  rememberMe: boolean;
}

const inputBase =
  "w-full px-3 sm:px-4 py-2.5 sm:py-3 rounded-lg transition-all text-sm sm:text-base border bg-background text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const SignIn: Component = () => {
  const { login, completeMFALogin } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [formData, setFormData] = createSignal<Partial<FormData>>({
    email: "",
    password: "",
    rememberMe: true,
  });
  const [error, setError] = createSignal<string>("");
  // Two signals, not one flag. `error` is the sentence; `fieldError` names the
  // single input at fault, or nothing. They used to be one boolean, so an
  // "OAuth provider not configured" reply reddened the email AND password
  // boxes — telling the user to go and fix two values that were correct.
  const [fieldError, setFieldError] = createSignal<AuthErrorField>(null);
  const [showPassword, setShowPassword] = createSignal(false);
  const [isLoading, setIsLoading] = createSignal(false);
  const [socialLoading, setSocialLoading] = createSignal<string | null>(null);

  // Set once the password step passes for an account with two-factor auth.
  const [mfaChallenge, setMfaChallenge] = createSignal<{ token: string; email: string } | null>(
    null,
  );
  const [mfaCode, setMfaCode] = createSignal("");
  const [useRecoveryCode, setUseRecoveryCode] = createSignal(false);

  const clearErrors = () => {
    setError("");
    setFieldError(null);
  };

  const showAuthError = (err: unknown, action: Parameters<typeof describeAuthError>[1]) => {
    const { message, field } = describeAuthError(err, action);
    setError(message);
    setFieldError(field);
  };

  const handleMfaSubmit = async (e: Event) => {
    e.preventDefault();
    const challenge = mfaChallenge();
    if (!challenge) return;

    const entered = mfaCode().trim();
    if (!entered) {
      setError(useRecoveryCode() ? "Enter a recovery code" : "Enter your 6-digit code");
      setFieldError("code");
      return;
    }

    setIsLoading(true);
    clearErrors();

    try {
      await completeMFALogin(challenge.token, useRecoveryCode() ? "" : entered, {
        recoveryCode: useRecoveryCode() ? entered : undefined,
        rememberMe: formData().rememberMe || false,
      });
    } catch (err: unknown) {
      showAuthError(err, "mfa");
      setMfaCode("");
    } finally {
      setIsLoading(false);
    }
  };

  const restartSignIn = () => {
    setMfaChallenge(null);
    setMfaCode("");
    setUseRecoveryCode(false);
    clearErrors();
    setFormData((prev) => ({ ...prev, password: "" }));
  };

  const googleLoginMutation = useGoogleLoginMutation();
  const appleLoginMutation = useAppleLoginMutation();

  // Social sign-in on this page can still create an account; the server says
  // so, and a brand-new one sees the trip questionnaire once on the way.
  const afterAuthNavigate = (result: { userId: string; isNewUser: boolean }) => {
    const returnTo =
      (searchParams.returnTo as string | undefined) || sessionStorage.getItem("auth_return_to");
    if (returnTo) sessionStorage.removeItem("auth_return_to");
    void afterSignInTarget({ ...result, returnTo }).then((target) => navigate(target));
  };

  const handleGoogleLogin = async () => {
    // onFlush: a mutation is an action, and a plain write made in the same
    // frame would be held until it settles.
    onFlush(() => {
      setSocialLoading("google");
      clearErrors();
    });
    try {
      afterAuthNavigate(await googleLoginMutation.mutate());
    } catch (err: unknown) {
      showAuthError(err, "google");
    } finally {
      setSocialLoading(null);
    }
  };

  const handleAppleLogin = async () => {
    // onFlush: a mutation is an action, and a plain write made in the same
    // frame would be held until it settles.
    onFlush(() => {
      setSocialLoading("apple");
      clearErrors();
    });
    try {
      afterAuthNavigate(await appleLoginMutation.mutate());
    } catch (err: unknown) {
      showAuthError(err, "apple");
    } finally {
      setSocialLoading(null);
    }
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setIsLoading(true);
    clearErrors();

    const data = formData();

    // Which box is empty is knowable here, so say which rather than marking
    // both and leaving the user to work it out.
    if (!data.email || !data.password) {
      setError(!data.email ? "Enter your email address." : "Enter your password.");
      setFieldError(!data.email ? "email" : "password");
      setIsLoading(false);
      return;
    }

    try {
      const outcome = await login(data.email, data.password, data.rememberMe || false);

      // Password was right, but the account has two-factor auth. No session
      // exists yet — swap the form for the code step and keep the challenge
      // token, which is the only thing that can finish this login.
      if (outcome.mfaRequired) {
        setMfaChallenge({ token: outcome.mfaToken, email: outcome.email });
      }
    } catch (err: unknown) {
      showAuthError(err, "sign-in");
    } finally {
      setIsLoading(false);
    }
  };

  // border-input, not border-border. They are the same value today, which is why
  // nobody noticed, but --input is the token meant to give a text field a
  // boundary a person can see, and --border is for decorative hairlines. The
  // moment the palette makes them differ, an input drawn with --border loses
  // the contrast that identifies it as something you can type into.
  const getInputClass = (field: Exclude<AuthErrorField, null>) =>
    fieldError() === field
      ? `${inputBase} border-2 border-destructive focus:ring-2 focus:ring-destructive`
      : `${inputBase} border-input focus:ring-2 focus:ring-ring focus:border-transparent`;

  // The second-factor step replaces the form entirely: at this point the
  // password is already accepted and re-showing it invites people to retype it.
  const MfaStep = () => (
    <AuthLayout>
      <div class="text-left mb-6 space-y-2">
        <p class="text-xs uppercase tracking-[0.2em] text-primary">Two-factor authentication</p>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight leading-tight text-foreground">
          Enter your code to finish signing in.
        </h1>
        <p class="text-muted-foreground text-sm sm:text-base">
          <Show
            when={useRecoveryCode()}
            fallback={<>Open your authenticator app for the 6-digit code.</>}
          >
            Enter one of the recovery codes you saved when you turned this on.
          </Show>
        </p>
      </div>

      <form onSubmit={handleMfaSubmit} class="space-y-3 sm:space-y-4">
        <Show when={error()}>
          <div class="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive">
            <p class="text-sm">{error()}</p>
          </div>
        </Show>

        <div>
          <Label
            for="mfa-code"
            class="block text-xs sm:text-sm font-semibold mb-1 sm:mb-2 text-foreground"
          >
            {useRecoveryCode() ? "Recovery code" : "Authentication code"}
          </Label>
          <TextFieldRoot>
            <TextField
              id="mfa-code"
              type="text"
              value={mfaCode()}
              onInput={(e) => {
                setMfaCode(e.currentTarget.value);
                clearErrors();
              }}
              placeholder={useRecoveryCode() ? "ABCDE-FGHJK" : "123456"}
              // inputmode numeric brings up the digit keypad on phones, which is
              // where most people read their authenticator.
              inputmode={useRecoveryCode() ? "text" : "numeric"}
              autocomplete="one-time-code"
              autocapitalize={useRecoveryCode() ? "characters" : "off"}
              maxlength={useRecoveryCode() ? 20 : 6}
              class={`${getInputClass("code")} tracking-[0.3em] text-center text-lg`}
              autofocus
              required
            />
          </TextFieldRoot>
        </div>

        <Button
          type="submit"
          disabled={isLoading()}
          class="w-full py-2.5 sm:py-3 rounded-lg font-semibold text-sm sm:text-base"
        >
          {isLoading() ? "Verifying…" : "Verify and sign in"}
        </Button>

        <div class="flex items-center justify-between text-xs sm:text-sm">
          <button
            type="button"
            class="text-primary hover:underline"
            onClick={() => {
              setUseRecoveryCode((v) => !v);
              setMfaCode("");
              clearErrors();
            }}
          >
            {useRecoveryCode() ? "Use your authenticator app" : "Lost your phone?"}
          </button>
          <button
            type="button"
            class="text-muted-foreground hover:underline"
            onClick={restartSignIn}
          >
            Back to sign in
          </button>
        </div>
      </form>
    </AuthLayout>
  );

  return (
    <Show when={!mfaChallenge()} fallback={<MfaStep />}>
      <AuthLayout>
        <div class="text-left mb-6 space-y-2">
          <p class="text-xs uppercase tracking-[0.2em] text-primary">Sign back in</p>
          <h1 class="text-2xl sm:text-3xl font-bold tracking-tight leading-tight text-foreground">
            Continue planning with your taste profile.
          </h1>
          <p class="text-muted-foreground text-sm sm:text-base">
            Search stays free. Chat, saves, and sync unlock here.
          </p>
        </div>

        <form onSubmit={handleSubmit} class="space-y-3 sm:space-y-4">
          <Show when={error()}>
            <div class="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive">
              <p class="text-sm">{error()}</p>
            </div>
          </Show>
          <div>
            <Label
              for="signin-email"
              class="block text-xs sm:text-sm font-semibold mb-1 sm:mb-2 text-foreground"
            >
              Email address
            </Label>
            <TextFieldRoot>
              <TextField
                id="signin-email"
                type="email"
                autocomplete="email"
                placeholder="Enter your email"
                value={formData().email || ""}
                onInput={(e) => {
                  setFormData((prev) => ({ ...prev, email: e.currentTarget.value }));
                  clearErrors();
                }}
                class={getInputClass("email")}
                required
              />
            </TextFieldRoot>
          </div>

          <div>
            <Label
              for="signin-password"
              class="block text-xs sm:text-sm font-semibold mb-1 sm:mb-2 text-foreground"
            >
              Password
            </Label>
            <div class="relative">
              <TextFieldRoot>
                <TextField
                  id="signin-password"
                  type={showPassword() ? "text" : "password"}
                  autocomplete="current-password"
                  placeholder="Enter your password"
                  value={formData().password || ""}
                  onInput={(e) => {
                    setFormData((prev) => ({ ...prev, password: e.currentTarget.value }));
                    clearErrors();
                  }}
                  class={`${getInputClass("password")} pr-10 sm:pr-12`}
                  required
                />
              </TextFieldRoot>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                onClick={() => setShowPassword(!showPassword())}
                aria-label={showPassword() ? "Hide password" : "Show password"}
                aria-pressed={showPassword() ? "true" : "false"}
                class="absolute right-1 top-1/2 -translate-y-1/2 h-10 w-10 text-muted-foreground hover:text-primary"
              >
                {showPassword() ? (
                  <EyeClosed class="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
                ) : (
                  <Eye class="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>

          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-0 text-xs sm:text-sm">
            <Checkbox
              checked={formData().rememberMe ?? true}
              onChange={(checked) => setFormData((prev) => ({ ...prev, rememberMe: checked }))}
              class="flex min-h-11 items-center gap-2 sm:min-h-0"
            >
              <CheckboxControl aria-label="Remember me" />
              <CheckboxLabel class="text-muted-foreground">Remember me</CheckboxLabel>
            </Checkbox>
            <a
              href="/auth/forgot-password"
              class="inline-flex min-h-11 items-center text-primary hover:text-primary/80 underline-offset-4 sm:min-h-0"
            >
              Forgot password?
            </a>
          </div>

          <Button
            type="submit"
            disabled={isLoading()}
            class="w-full py-3 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold shadow-lg"
          >
            {isLoading() ? "Signing in..." : "Sign in"}
          </Button>

          <div class="relative my-6">
            <div class="absolute inset-0 flex items-center">
              <div class="w-full border-t border-border" />
            </div>
            <div class="relative flex justify-center text-sm">
              <span class="px-2 bg-card text-muted-foreground">Or continue with</span>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Button
              variant="outline"
              class="py-2.5 sm:py-3 text-sm sm:text-base bg-card border border-border text-foreground hover:bg-muted"
              onClick={handleGoogleLogin}
              disabled={socialLoading() !== null || isLoading()}
            >
              <svg class="w-4 h-4 sm:w-5 sm:h-5 mr-1.5 sm:mr-2" viewBox="0 0 24 24">
                <path
                  fill="currentColor"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="currentColor"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="currentColor"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="currentColor"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              {socialLoading() === "google" ? "Signing in..." : "Google"}
            </Button>
            <Button
              variant="outline"
              class="py-2.5 sm:py-3 text-sm sm:text-base bg-card border border-border text-foreground hover:bg-muted"
              onClick={handleAppleLogin}
              disabled={socialLoading() !== null || isLoading()}
            >
              <svg
                class="w-4 h-4 sm:w-5 sm:h-5 mr-1.5 sm:mr-2"
                fill="currentColor"
                viewBox="0 0 24 24"
              >
                <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
              </svg>
              {socialLoading() === "apple" ? "Signing in..." : "Apple"}
            </Button>
          </div>
        </form>

        <div class="text-center mt-4 sm:mt-6">
          <span class="text-muted-foreground text-sm sm:text-base">Don't have an account? </span>
          <a
            href="/auth/signup"
            class="inline-flex min-h-11 items-center text-primary hover:text-primary/80 underline-offset-4 font-semibold text-sm sm:min-h-0 sm:text-base"
          >
            Sign up
          </a>
        </div>
      </AuthLayout>
    </Show>
  );
};

export default SignIn;
