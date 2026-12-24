import { createSignal, Show, For, flush } from "solid-js";
import { ArrowUpRight, Check } from "~/ui/icons";
import { useUserSubscription, useCreateCustomerPortalSession } from "~/lib/api/billing";
import { Button } from "~/ui/button";
import { ProtectedRoute } from "~/contexts/AuthContext";
import { isProPlan, planDisplayName } from "~/lib/subscription";

const FREE_FEATURES = [
  "10 AI planning requests per day",
  "Full multi-day Trip Kit",
  "MCP data tools",
];

const PRO_FEATURES = [
  "Unlimited AI planning (fair-use)",
  "Full multi-day Trip Kit",
  "MCP plan_itinerary",
  "Priority feature access",
];

function BillingPageContent() {
  const subscriptionQuery = useUserSubscription();
  const createPortalMutation = useCreateCustomerPortalSession();

  const [error, setError] = createSignal<string | null>(null);

  const subscription = () => subscriptionQuery.data;
  const plan = () => subscription()?.plan || "free";
  const pro = () => isProPlan(plan());
  const planName = () => planDisplayName(plan());

  const usageLabel = () => {
    const usage = subscription()?.usage;
    if (!usage) return "—";
    if (usage.requestsLimit >= 9999) {
      return `${usage.requestsToday} today (unlimited)`;
    }
    return `${usage.requestsToday} / ${usage.requestsLimit}`;
  };

  const usagePercentage = () => {
    const usage = subscription()?.usage;
    if (!usage || usage.requestsLimit >= 9999 || usage.requestsLimit <= 0) return 0;
    return Math.min((usage.requestsToday / usage.requestsLimit) * 100, 100);
  };

  const handleManageBilling = async () => {
    setError(null);
    // Land this before the mutation starts: a mutation holds the writes made
    // in its own frame until it settles.
    flush();
    try {
      const result = await createPortalMutation.mutate({
        returnUrl: window.location.href,
      });
      if (result.url) {
        window.location.href = result.url;
      }
    } catch (e) {
      console.error("Failed to open billing portal:", e);
      setError(e instanceof Error ? e.message : "Could not open billing portal");
    }
  };

  return (
    <div class="min-h-screen relative bg-background transition-colors">
      <div class="relative max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <h1 class="mb-8 text-3xl font-bold text-foreground">Plan & Billing</h1>

        <Show when={error()}>
          <div class="mb-6 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error()}
          </div>
        </Show>

        <div class="grid gap-6 lg:grid-cols-3">
          <div class="loci-card p-6 sm:p-8 lg:col-span-2">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 class="text-2xl font-bold text-foreground">{planName()} plan</h2>
                <Show when={pro()}>
                  <p class="mt-1 text-muted-foreground">$9.99 a month</p>
                </Show>
              </div>
              <Show when={pro()}>
                <Button
                  onClick={() => void handleManageBilling()}
                  disabled={createPortalMutation.isPending}
                >
                  Manage billing
                  <ArrowUpRight class="ml-1 h-4 w-4" aria-hidden="true" />
                </Button>
              </Show>
            </div>

            <div class="mt-8 grid gap-8 sm:grid-cols-2">
              <div>
                <h3 class="text-sm font-medium text-muted-foreground">AI requests today</h3>
                <p class="mt-1 text-2xl font-bold text-foreground">{usageLabel()}</p>
                <Show when={!pro()}>
                  <div class="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      class="h-full rounded-full bg-primary transition-[width] duration-500"
                      style={{ width: `${usagePercentage()}%` }}
                    />
                  </div>
                </Show>
              </div>
              <div>
                <h3 class="text-sm font-medium text-muted-foreground">Included</h3>
                <ul class="mt-2 space-y-1.5">
                  <For each={pro() ? PRO_FEATURES : FREE_FEATURES}>
                    {(feature) => (
                      <li class="flex items-center gap-2 text-sm text-foreground">
                        <Check class="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        {feature}
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </div>
          </div>

          <div class="space-y-3 text-sm">
            <Show when={pro()}>
              <p class="text-muted-foreground">
                Payment method, invoices and cancellation are under Manage billing.
              </p>
            </Show>
            <a href="/pricing" class="block font-medium text-primary hover:underline">
              See everything that's included
            </a>
            <a href="/support" class="block font-medium text-primary hover:underline">
              Contact support
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

// Everything on this page is the signed-in user's own. Unguarded, it rendered
// the whole shell to a logged-out visitor and fired the authed RPCs behind it.
export default function BillingPage() {
  return (
    <ProtectedRoute>
      <BillingPageContent />
    </ProtectedRoute>
  );
}
