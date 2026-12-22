import { Errored, For, Loading } from "solid-js";
import { Button } from "~/ui/button";
import { ArrowRight } from "~/ui/icons";
import { useCreateApiKey } from "~/lib/api/api-keys";
import { CardSkeleton } from "./CardSkeleton";
import { ConnectAgentCard } from "./ConnectAgentCard";
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_GUIDE_URL,
  ASSISTANT_LABEL,
  ASSISTANT_SUBTITLE,
} from "./copy";
import { ConnectedAgentsCard } from "./ConnectedAgentsCard";
import { IssuedKeyCard } from "./IssuedKeyCard";
import { ModelProviderCard } from "./ModelProviderCard";
import { MuseCard } from "./MuseCard";
import OutboundConnections from "./OutboundConnections";
import { TelegramCard } from "./TelegramCard";
import type { JSX } from "@solidjs/web";

export type Notify = (message: string, type: "success" | "error") => void;

interface ConnectionsPageProps {
  onNotification: Notify;
}

/**
 * A card that cannot take the page down with it.
 *
 * Every card reads its own RPC. The error boundary keeps a thrown one inside
 * the card, and the Loading keeps a pending one from reaching the route-level
 * boundary in app.tsx — which is the one that used to swap the whole settings
 * page for a spinner when a single query rekeyed.
 */
function Island(props: { children: JSX.Element }) {
  return (
    <Errored
      fallback={(err, reset) => (
        <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4">
          <p class="text-sm text-destructive">
            Couldn't load this section.{" "}
            <span class="text-destructive/80">
              {err() instanceof Error ? (err() as Error).message : String(err())}
            </span>
          </p>
          <Button variant="outline" size="sm" onClick={reset}>
            Retry
          </Button>
        </div>
      )}
    >
      <Loading fallback={<CardSkeleton />}>{props.children}</Loading>
    </Errored>
  );
}

/**
 * What a connected assistant is for, before how to connect one: example
 * questions (each backed by a real MCP tool, see copy.ts) and the full guide.
 * Static, so it needs no Island.
 */
function AssistantExamples() {
  return (
    <section
      aria-labelledby="assistant-examples"
      class="rounded-xl border border-border bg-card p-5 sm:p-6"
    >
      <h2 id="assistant-examples" class="text-base font-semibold text-foreground">
        What can it do?
      </h2>
      <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
        Once connected, ask it things like:
      </p>
      <ul class="mt-3 space-y-1.5 text-sm text-foreground">
        <For each={ASSISTANT_EXAMPLES}>{(example) => <li>“{example}”</li>}</For>
      </ul>
      <a
        href={ASSISTANT_GUIDE_URL}
        class="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
      >
        Full guide
        <ArrowRight class="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </section>
  );
}

/**
 * Settings → Connect your AI assistant (the "connections" tab).
 *
 * One page for everything that talks to something outside Loci on your
 * behalf. Reading order follows what somebody is most likely here to do: the
 * key they just made (only while it exists), what is already connected, then
 * connecting another agent (Muse first, since it needs only a message), then the less frequent Telegram and model-provider
 * choices, and finally the servers Loci itself calls.
 */
export function ConnectionsPage(props: ConnectionsPageProps) {
  // Owned here rather than in the agent panel: the issued key is shown at the
  // top of the page, by a different card than the one that made it.
  const create = useCreateApiKey();

  return (
    <div class="mx-auto w-full max-w-2xl space-y-6">
      <header class="space-y-2">
        {/* "Connections" stays as the eyebrow: the page also holds Telegram,
            the model provider and the servers Lugarly calls. */}
        <p class="font-coord text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          Connections
        </p>
        <h1 class="text-2xl font-semibold tracking-tight text-foreground">{ASSISTANT_LABEL}</h1>
        <p class="text-base leading-relaxed text-foreground">{ASSISTANT_SUBTITLE}</p>
        <p class="text-sm leading-relaxed text-muted-foreground">
          Let an agent you already use — Claude Code, Codex, Cursor, Hermes — plan with your Lugarly
          data. Each connection gets its own key, so you can turn one off without touching the
          others.
        </p>
      </header>

      <AssistantExamples />
      <Island>
        <IssuedKeyCard create={create} />
      </Island>
      <Island>
        <ConnectedAgentsCard onNotification={props.onNotification} />
      </Island>
      <Island>
        <MuseCard />
      </Island>
      <Island>
        <ConnectAgentCard create={create} onNotification={props.onNotification} />
      </Island>
      <Island>
        <TelegramCard onNotification={props.onNotification} />
      </Island>
      <Island>
        <ModelProviderCard onNotification={props.onNotification} />
      </Island>
      <Island>
        <div class="rounded-xl border border-border bg-card p-5 sm:p-6">
          <OutboundConnections onNotification={props.onNotification} />
        </div>
      </Island>
    </div>
  );
}

export default ConnectionsPage;
