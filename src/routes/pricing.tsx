import { Link, Title, Meta } from "@solidjs/meta";
import { For, Show } from "solid-js";
import { Check, Heart, Plug } from "~/ui/icons";
import { useAuth } from "~/contexts/AuthContext";
import { useUserSubscription } from "~/lib/api/billing";
import { isProPlan } from "~/lib/subscription";

// Pro is not on sale (owner decision, 2026-12-22). Every line below must hold
// for a free account in production: plan gating is off (`PLAN_GATING_ENABLED`),
// so exports, lists and compare are open, and only the daily AI quota applies.
const FEATURES = [
  "10 AI planning requests a day",
  "Recommendations, maps and saved places",
  "Trip Kit for every day of the trip: Maps, calendar and PDF",
  "City comparison and multi-city trips",
  "MCP tools for your AI agent: places, lists, trips and planning",
];

const FAQ = [
  {
    q: "Do I need a card?",
    a: "No. A free account never asks for one. City Packs are separate, and each shows its own price.",
  },
  {
    q: "What happens after 10 requests?",
    a: "AI planning pauses until midnight UTC. Your trips, lists and exports keep working.",
  },
  {
    q: "What is the Trip Kit?",
    a: "Once your itinerary is ready, Trip Kit puts it on your phone: a multi-stop Google Maps route, calendar events (.ics) and a PDF.",
  },
];

export default function Pricing() {
  const { isAuthenticated } = useAuth();
  const subscriptionQuery = useUserSubscription(() => isAuthenticated());
  const pro = () => isProPlan(subscriptionQuery.data?.plan);

  return (
    <>
      <Title>Pricing — Lugarly is free | Lugarly AI Travel Companion</Title>
      <Meta
        name="description"
        content="Lugarly is free, with no card needed: 10 AI planning requests a day, and exports for every day of your trip."
      />
      <Meta property="og:title" content="Lugarly Pricing — Free" />
      <Meta
        property="og:description"
        content="Plan trips for free, with 10 AI planning requests a day. No card needed."
      />
      <Meta property="og:url" content="https://lugarly.com/pricing" />
      <Link rel="canonical" href="https://lugarly.com/pricing" />

      <script type="application/ld+json">
        {JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name: "Lugarly - AI Travel Companion",
          description: "AI-powered travel planning with Trip Kit exports",
          brand: { "@type": "Brand", name: "Lugarly" },
          offers: [
            {
              "@type": "Offer",
              name: "Free",
              price: "0",
              priceCurrency: "USD",
              availability: "https://schema.org/InStock",
            },
          ],
        })}
      </script>

      <div class="min-h-screen bg-background text-foreground transition-colors">
        <div class="max-w-4xl mx-auto px-4 py-12 space-y-12">
          <header class="text-center space-y-4">
            <h1 class="text-4xl md:text-6xl font-bold text-foreground">
              Lugarly is <span class="text-primary">free</span>
            </h1>
            <p class="text-xl text-muted-foreground max-w-2xl mx-auto leading-relaxed">
              Plan the trip, put it on your phone and take your friends along. No card needed.
            </p>
          </header>

          <section
            class="bg-card border-2 border-border rounded-2xl shadow-lg p-8 max-w-xl mx-auto"
            aria-labelledby="free-plan"
          >
            <div class="flex items-center mb-4 gap-3">
              <div class="bg-muted p-3 rounded-lg">
                <Heart class="w-6 h-6 text-muted-foreground" aria-hidden="true" />
              </div>
              <h2 id="free-plan" class="text-2xl font-bold">
                What you get
              </h2>
            </div>
            <ul class="space-y-2 mb-6">
              <For each={FEATURES}>
                {(f) => (
                  <li class="flex items-start gap-2 text-sm text-muted-foreground">
                    <Check class="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                    {f}
                  </li>
                )}
              </For>
            </ul>
            <a
              href={isAuthenticated() ? "/chat" : "/auth/signup"}
              class="block w-full text-center py-3 px-6 rounded-lg font-semibold bg-primary text-primary-foreground hover:opacity-90 transition"
            >
              {isAuthenticated() ? "Plan a trip" : "Get started free"}
            </a>
            <Show when={pro()}>
              <p class="mt-4 text-center text-sm text-muted-foreground">
                You're on Pro, and nothing about it changes.{" "}
                <a href="/billing" class="text-primary underline underline-offset-2">
                  Manage billing
                </a>
              </p>
            </Show>
          </section>

          <section class="rounded-3xl border border-border bg-card p-8 md:p-10 shadow-lg">
            <div class="flex flex-col md:flex-row md:items-center gap-6 justify-between">
              <div class="flex gap-4">
                <div class="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                  <Plug class="w-6 h-6 text-primary" aria-hidden="true" />
                </div>
                <div>
                  <h2 class="text-2xl font-bold mb-1">Use Lugarly inside your AI agent</h2>
                  <p class="text-muted-foreground max-w-xl">
                    Connect Claude, Codex, Gemini and others to search places and work with your
                    lists and saved trips.
                  </p>
                </div>
              </div>
              <a
                href="/mcp"
                class="inline-flex items-center justify-center rounded-lg border border-border px-5 py-2.5 font-medium hover:bg-muted transition shrink-0"
              >
                MCP setup guide
              </a>
            </div>
          </section>

          <section class="max-w-3xl mx-auto space-y-4" aria-labelledby="faq">
            <h2 id="faq" class="text-3xl font-bold text-center mb-8">
              FAQ
            </h2>
            <For each={FAQ}>
              {(item) => (
                <article class="bg-card rounded-lg p-6 border border-border">
                  <h3 class="font-semibold mb-2">{item.q}</h3>
                  <p class="text-muted-foreground text-sm">{item.a}</p>
                </article>
              )}
            </For>
          </section>
        </div>
      </div>
    </>
  );
}
