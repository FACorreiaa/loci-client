import { describe, expect, it } from "vite-plus/test";
import { MUSE_SAFETY_LINE, museMessage } from "./muse";

const URL = "https://api.lociai.fyi/mcp";

describe("museMessage", () => {
  // Pinned whole: the wording is shared across every app's "Connect Muse"
  // card and with apikey.MuseMessage on the server, so a reword is a choice.
  it("is the shared template with Lugarly's name and URL", () => {
    expect(museMessage(URL)).toBe(
      "Create a custom connector named Lugarly. It is a remote MCP server using streamable HTTP at https://api.lociai.fyi/mcp. " +
        'It needs the header "Authorization: Bearer <key>". ' +
        "Ask me for the key through your secure credential prompt, not in this chat. " +
        "Then list its tools to check that it works.",
    );
  });

  it("names the app, the URL and the secure credential prompt", () => {
    const message = museMessage(URL);
    expect(message).toContain("Lugarly");
    expect(message).toContain(URL);
    expect(message).toContain("secure credential prompt");
  });

  // The key goes only into the agent's credential prompt.
  it("carries no key, no key prefix and no placeholder", () => {
    const message = museMessage(URL);
    expect(message).not.toContain("loci_sk_");
    expect(message).not.toContain("PASTE_YOUR_KEY_HERE");
  });

  it("states the safety rule", () => {
    expect(MUSE_SAFETY_LINE).toBe(
      "Paste your key only into your assistant's secure credential prompt, never into a chat.",
    );
  });
});
