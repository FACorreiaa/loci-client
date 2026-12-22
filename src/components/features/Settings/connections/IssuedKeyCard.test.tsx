// @vitest-environment happy-dom
//
// The key-shown-once card as a person meets it, for a key made from the
// "Connect Muse" card and for one made under an ordinary client tab.

import { createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// The Muse message query needs a QueryClient; an old server's refusal is the
// case where the card falls back to the client's copy of the text.
vi.mock("~/lib/api/api-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/api/api-keys")>()),
  useMuseSetup: () => ({ isSuccess: false, data: undefined }),
}));

import type { CreatedApiKey, useCreateApiKey } from "~/lib/api/api-keys";
import { MCP_ENDPOINT } from "~/lib/mcp-endpoint";
import { MUSE_SAFETY_LINE, museMessage } from "~/lib/muse";
import { IssuedKeyCard } from "./IssuedKeyCard";

const KEY = "loci_sk_test_0123456789abcdef";

// Every setup block inlines the key, as the server renders them.
function issued(viaMuse: boolean): CreatedApiKey {
  return {
    key: {
      id: "k1",
      name: viaMuse ? "Muse" : "Laptop",
      keyPrefix: "loci_sk_test",
      scopes: ["read"],
      clientKind: "other",
    },
    plaintext: KEY,
    setup: {
      clientKind: "other",
      endpoint: MCP_ENDPOINT,
      configLabel: "MCP config",
      configLang: "json",
      config: `{"headers":{"Authorization":"Bearer ${KEY}"}}`,
      safeLabel: "Token from the environment",
      safeLang: "json",
      safe: '{"headers":{"Authorization":"Bearer ${LOCI_KEY}"}}',
      safeNote: "Keeps the key out of the file.",
      exportLine: `export LOCI_KEY=${KEY}`,
      prompt: `Connect to Lugarly at ${MCP_ENDPOINT} with the header Authorization: Bearer ${KEY}.`,
    },
    viaMuse,
  };
}

let host: HTMLDivElement | undefined;
let dispose: (() => void) | undefined;
let setData: (v: CreatedApiKey | undefined) => void;

function mount(initial: CreatedApiKey) {
  const [data, set] = createSignal<CreatedApiKey | undefined>(initial);
  setData = (v) => {
    set(() => v);
    flush();
  };
  const create = {
    get data() {
      return data();
    },
    reset: vi.fn(),
  } as unknown as ReturnType<typeof useCreateApiKey>;
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => <IssuedKeyCard create={create} />, host);
  flush();
}

const text = () => host!.textContent ?? "";
const occurrences = (haystack: string, needle: string) => haystack.split(needle).length - 1;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  host = undefined;
});

describe("IssuedKeyCard", () => {
  it("a Muse key is shown once, with the message and the safety line, and no setup", () => {
    mount(issued(true));
    // Once in the visible text and once in the whole markup: no setup block,
    // attribute or hidden copy carries it.
    expect(occurrences(text(), KEY)).toBe(1);
    expect(occurrences(host!.innerHTML, KEY)).toBe(1);
    expect(text()).not.toContain("Setup prompt");
    expect(text()).not.toContain("Authorization: Bearer loci_sk_");
    expect(text()).not.toContain("export LOCI_KEY");
    expect(text()).toContain("Message for Muse");
    expect(text()).toContain(museMessage(MCP_ENDPOINT));
    expect(text()).toContain(MUSE_SAFETY_LINE);
  });

  it("an ordinary key keeps today's setup, key inlined", () => {
    mount(issued(false));
    expect(text()).toContain("Setup prompt");
    expect(text()).toContain(`export LOCI_KEY=${KEY}`);
    expect(occurrences(text(), KEY)).toBeGreaterThan(1);
    expect(text()).not.toContain("Message for Muse");
    expect(text()).not.toContain(MUSE_SAFETY_LINE);
  });

  it("an ordinary key made after a Muse one gets its setup back", () => {
    mount(issued(true));
    expect(text()).not.toContain("Setup prompt");
    setData(issued(false));
    expect(text()).toContain("Setup prompt");
    expect(text()).not.toContain("Message for Muse");
  });
});
