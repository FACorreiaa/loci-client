import { describe, expect, it } from "vite-plus/test";
import { oauthFormPostRedirect } from "./oauth-form-post";

const CALLBACK = "https://lociai.fyi/auth/oauth/apple/callback";

const post = (url: string, body: Record<string, string>) =>
  new Request(url, { method: "POST", body: new URLSearchParams(body) });

describe("oauthFormPostRedirect", () => {
  it("turns Apple's form post into the GET the callback page reads", async () => {
    const res = await oauthFormPostRedirect(post(CALLBACK, { code: "c.0.a&b", state: "s=1" }));

    expect(res?.status).toBe(303);
    const to = new URL(res?.headers.get("Location") ?? "");
    expect(to.origin + to.pathname).toBe(CALLBACK);
    expect(to.searchParams.get("code")).toBe("c.0.a&b");
    expect(to.searchParams.get("state")).toBe("s=1");
  });

  it("passes a cancelled sign-in on, so the page can say so", async () => {
    const res = await oauthFormPostRedirect(
      post(CALLBACK, { error: "user_cancelled_authorize", state: "s" }),
    );
    const to = new URL(res?.headers.get("Location") ?? "");
    expect(to.searchParams.get("error")).toBe("user_cancelled_authorize");
    expect(to.searchParams.has("code")).toBe(false);
  });

  it("leaves out what the page does not read: the name and email, and the id token", async () => {
    const res = await oauthFormPostRedirect(
      post(CALLBACK, { code: "c", state: "s", user: '{"email":"a@b.c"}', id_token: "jwt" }),
    );
    const to = new URL(res?.headers.get("Location") ?? "");
    expect([...to.searchParams.keys()].sort()).toEqual(["code", "state"]);
  });

  it("keeps the code out of caches and referrers", async () => {
    const res = await oauthFormPostRedirect(post(CALLBACK, { code: "c" }));
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(res?.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("answers a body that is not a form with the bare callback page", async () => {
    const res = await oauthFormPostRedirect(
      new Request(CALLBACK, {
        method: "POST",
        body: "{}",
        headers: { "Content-Type": "text/plain" },
      }),
    );
    expect(res?.status).toBe(303);
    expect(res?.headers.get("Location")).toBe(CALLBACK);
  });

  it("does not touch a GET or any other path", async () => {
    expect(await oauthFormPostRedirect(new Request(CALLBACK))).toBeNull();
    expect(await oauthFormPostRedirect(post("https://lociai.fyi/trips", { code: "c" }))).toBeNull();
    expect(
      await oauthFormPostRedirect(
        post("https://lociai.fyi/auth/oauth/a/b/callback", { code: "c" }),
      ),
    ).toBeNull();
  });
});
