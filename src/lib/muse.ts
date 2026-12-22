/**
 * What to send Muse, an agent app that builds its own connector when asked.
 *
 * Muse has no form for a connector, and it keeps a key safe only when the key
 * goes into its own credential prompt. So the message says where the key goes
 * and never holds one. The wording is shared, verbatim, with every other app's
 * "Connect Muse" card; only the name and the URL change.
 *
 * The server writes the same text (`apikey.MuseMessage`, returned by
 * GetSetupInstructions for "muse"), and the settings card prefers that. This
 * copy is for the public /mcp guide, which is read signed out and cannot call
 * the RPC, and for a settings page talking to a server that predates it.
 */
export const MUSE_APP_NAME = "Lugarly";

export function museMessage(url: string): string {
  return [
    `Create a custom connector named ${MUSE_APP_NAME}. It is a remote MCP server using streamable HTTP at ${url}.`,
    'It needs the header "Authorization: Bearer <key>".',
    "Ask me for the key through your secure credential prompt, not in this chat.",
    "Then list its tools to check that it works.",
  ].join(" ");
}

/** The one rule the whole flow depends on, said the same way everywhere. */
export const MUSE_SAFETY_LINE =
  "Paste your key only into your assistant's secure credential prompt, never into a chat.";
