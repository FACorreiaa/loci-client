import { Code, ConnectError } from "@connectrpc/connect";
import { createSignal, onFlush, Show } from "solid-js";
import { useChangeEmailMutation } from "~/lib/api/auth-connect";
import { isValidEmail } from "~/lib/utils";
import { Button } from "~/ui/button";
import { Mail } from "~/ui/icons";
import { Label } from "~/ui/label";
import { TextField, TextFieldRoot } from "~/ui/textfield";

interface ChangeEmailProps {
  currentEmail: string;
}

type Errors = { email?: string; password?: string; form?: string };

const errorsFor = (err: unknown): Errors => {
  const code = ConnectError.from(err).code;
  if (code === Code.Unauthenticated) return { password: "That password isn't right." };
  if (code === Code.AlreadyExists) return { email: "Another account already uses that email." };
  return { form: "Couldn't start the change. Try again in a moment." };
};

/**
 * Ask for a new account email. Nothing moves until the link mailed to the new
 * address is opened (see ConfirmEmailChange).
 */
export default function ChangeEmail(props: ChangeEmailProps) {
  const changeEmail = useChangeEmailMutation();

  const [newEmail, setNewEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [errors, setErrors] = createSignal<Errors>({});
  const [sentTo, setSentTo] = createSignal("");

  const validate = (email: string): Errors => {
    const next: Errors = {};
    if (!isValidEmail(email)) next.email = "Enter a valid email address.";
    else if (email.toLowerCase() === props.currentEmail.toLowerCase()) {
      next.email = "That's already your email.";
    }
    if (!password()) next.password = "Enter your current password.";
    return next;
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    const email = newEmail().trim();
    const invalid = validate(email);
    if (Object.keys(invalid).length > 0) {
      setErrors(invalid);
      return;
    }
    // The mutation is an action and would hold a plain write until it settles.
    onFlush(() => {
      setErrors({});
      setSentTo("");
    });
    try {
      await changeEmail.mutate({ newEmail: email, password: password() });
      setSentTo(email);
      setNewEmail("");
      setPassword("");
    } catch (err) {
      setErrors(errorsFor(err));
    }
  };

  return (
    <form onSubmit={handleSubmit} class="space-y-4" novalidate>
      <div>
        <h3 class="text-lg font-semibold text-foreground flex items-center gap-2">
          <Mail class="w-5 h-5 text-primary" />
          Email
        </h3>
        <p class="text-sm text-muted-foreground mt-1">{props.currentEmail}</p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label for="new-email" class="text-sm">
            New email
          </Label>
          <TextFieldRoot class="mt-1">
            <TextField
              id="new-email"
              type="email"
              autocomplete="email"
              value={newEmail()}
              onInput={(e) => setNewEmail(e.currentTarget.value)}
              aria-describedby={errors().email ? "new-email-error" : undefined}
            />
          </TextFieldRoot>
          <Show when={errors().email}>
            <p id="new-email-error" class="text-xs text-destructive mt-1">
              {errors().email}
            </p>
          </Show>
        </div>

        <div>
          <Label for="email-password" class="text-sm">
            Current password
          </Label>
          <TextFieldRoot class="mt-1">
            <TextField
              id="email-password"
              type="password"
              autocomplete="current-password"
              value={password()}
              onInput={(e) => setPassword(e.currentTarget.value)}
              aria-describedby={errors().password ? "email-password-error" : undefined}
            />
          </TextFieldRoot>
          <Show when={errors().password}>
            <p id="email-password-error" class="text-xs text-destructive mt-1">
              {errors().password}
            </p>
          </Show>
        </div>
      </div>

      <p class="text-sm text-muted-foreground">
        If you only sign in with Google or Apple,{" "}
        <a href="/auth/forgot-password" class="text-primary underline underline-offset-4">
          set a password
        </a>{" "}
        first.
      </p>

      <Show when={errors().form}>
        <p role="alert" class="text-sm text-destructive">
          {errors().form}
        </p>
      </Show>
      <Show when={sentTo()}>
        <p role="status" class="text-sm text-foreground">
          Open the link we sent to {sentTo()} within an hour. Your email stays the same until then.
        </p>
      </Show>

      <div class="flex justify-end">
        <Button type="submit" disabled={changeEmail.isPending}>
          {changeEmail.isPending ? "Sending…" : "Send confirmation link"}
        </Button>
      </div>
    </form>
  );
}
