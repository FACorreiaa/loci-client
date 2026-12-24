// @vitest-environment happy-dom
import { Code, ConnectError } from "@connectrpc/connect";
import { flush } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("~/lib/api/auth-connect", () => ({
  useChangeEmailMutation: () => ({ mutate, isPending: false }),
}));

import ChangeEmail from "./ChangeEmail";

let host: HTMLDivElement;
let dispose: () => void;

const input = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;
const type = (id: string, value: string) => {
  input(id).value = value;
  input(id).dispatchEvent(new InputEvent("input", { bubbles: true }));
  flush();
};
const submit = async () => {
  host
    .querySelector("form")!
    .dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

beforeEach(() => {
  mutate.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => <ChangeEmail currentEmail="me@example.com" />, host);
  flush();
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("ChangeEmail", () => {
  it("asks for the change and says where the link went", async () => {
    mutate.mockResolvedValue({ success: true });
    type("new-email", " new@example.com ");
    type("email-password", "correct horse");
    await submit();

    expect(mutate).toHaveBeenCalledWith({
      newEmail: "new@example.com",
      password: "correct horse",
    });
    expect(host.querySelector('[role="status"]')?.textContent).toContain("new@example.com");
    expect(input("email-password").value).toBe("");
  });

  it("refuses a bad address, the current address, and a missing password", async () => {
    type("new-email", "nope");
    await submit();
    expect(host.textContent).toContain("Enter a valid email address.");
    expect(host.textContent).toContain("Enter your current password.");

    type("new-email", "ME@example.com");
    type("email-password", "correct horse");
    await submit();
    expect(host.textContent).toContain("That's already your email.");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("puts a wrong password and a taken address on their own fields", async () => {
    type("new-email", "new@example.com");
    type("email-password", "wrong horse");

    mutate.mockRejectedValueOnce(new ConnectError("invalid credentials", Code.Unauthenticated));
    await submit();
    expect(host.querySelector("#email-password-error")?.textContent).toContain("isn't right");
    expect(host.querySelector('[role="status"]')).toBeNull();

    mutate.mockRejectedValueOnce(new ConnectError("user exists", Code.AlreadyExists));
    await submit();
    expect(host.querySelector("#new-email-error")?.textContent).toContain("already uses");
    expect(host.querySelector("#email-password-error")).toBeNull();
  });
});
