import { useSearchParams } from "@solidjs/router";
import { Button } from "~/ui/button";
import { CodeBlock } from "~/ui/code-block";
import { useMuseSetup } from "~/lib/api/api-keys";
import { MCP_ENDPOINT } from "~/lib/mcp-endpoint";
import { MUSE_SAFETY_LINE } from "~/lib/muse";
import { SectionCard } from "./SectionCard";
import { museCardMessage } from "./state";

/** The id ConnectAgentCard puts on its section, so this card can send people there. */
export const CONNECT_AGENT_ID = "connect-agent";

/**
 * Connect Muse: a message that has the agent build the connector itself.
 *
 * Sits beside the per-client tabs rather than among them: Muse is not a kind a
 * key is stored as. Its key is made in the normal form under "Other MCP
 * client", and the message never contains it — the user pastes the key only
 * into the secure prompt Muse opens. That is also why this card does not reuse
 * SetupBlocks, whose prompt carries the key and is meant to be pasted into the
 * agent.
 */
export function MuseCard() {
  const q = useMuseSetup();
  // Guarded like AgentPanel's read. An error (a server without the "muse"
  // entry) is not shown: the card falls back to the client's copy of the text.
  const message = () => museCardMessage(q.isSuccess ? q.data : undefined, MCP_ENDPOINT);

  const [, setSearchParams] = useSearchParams();

  const goToKeyForm = () => {
    setSearchParams({ agent: "other" }, { replace: true });
    const card = document.getElementById(CONNECT_AGENT_ID);
    card?.scrollIntoView({ behavior: "smooth", block: "start" });
    // The "Other MCP client" panel renders after the tab switch lands.
    requestAnimationFrame(() => {
      card
        ?.querySelector<HTMLInputElement>(
          '[role="tabpanel"] input[type="text"], [role="tabpanel"] input:not([type])',
        )
        ?.focus({
          preventScroll: true,
        });
    });
  };

  return (
    <SectionCard
      title="Connect Muse"
      description="Muse builds the connection itself when you ask it to. It needs a key."
    >
      <ol class="list-decimal space-y-4 pl-5 text-sm text-muted-foreground">
        <li class="space-y-2">
          <p>
            Create a key under <span class="text-foreground">Other MCP client</span>, name it Muse,
            and copy it.
          </p>
          <Button variant="outline" size="sm" onClick={goToKeyForm}>
            Go to the key form
          </Button>
        </li>
        <li class="space-y-2">
          <p>Send this to Muse.</p>
          <CodeBlock heading="Message for Muse" lang="text" body={message()} />
        </li>
        <li>Enter the key only in the secure prompt Muse opens, never in the chat.</li>
      </ol>
      <p class="text-xs leading-relaxed text-muted-foreground">{MUSE_SAFETY_LINE}</p>
    </SectionCard>
  );
}
