import { For } from "solid-js";
import { Link, Title, Meta } from "@solidjs/meta";
import { Button } from "~/ui/button";

const FEATURES = [
  {
    title: "Ask in your own words",
    body: "Search for what you mean, such as a quiet lunch near the river. Results match the meaning as well as the keywords.",
  },
  {
    title: "Suggestions that fit your taste",
    body: "Lugarly learns from the interests you set and the places you save.",
  },
  {
    title: "Filters for the day you have",
    body: "Narrow places by distance, opening hours, interests and the time you have, from 30 minutes to a full day.",
  },
  {
    title: "Everything on a map",
    body: "See places, routes and directions on one map.",
  },
  {
    title: "Lists and trips",
    body: "Save places, group them into lists and turn them into an itinerary.",
  },
  {
    title: "It remembers the conversation",
    body: "Ask for restaurants downtown, then ask for something similar but vegetarian. Lugarly keeps the area and changes the food.",
  },
];

export default function Features() {
  return (
    <>
      <Title>How Lugarly works | Lugarly</Title>
      <Meta
        name="description"
        content="Ask for places in your own words, filter by the time you have, and turn what you save into a trip. See how Lugarly plans a city."
      />
      <Meta property="og:title" content="How Lugarly works" />
      <Meta
        property="og:description"
        content="Ask for places in your own words, filter by the time you have, and turn what you save into a trip. See how Lugarly plans a city."
      />
      <Meta property="og:url" content="https://lugarly.com/features" />
      <Meta name="twitter:title" content="How Lugarly works" />
      <Meta
        name="twitter:description"
        content="Ask for places in your own words, filter by the time you have, and turn what you save into a trip. See how Lugarly plans a city."
      />
      <Link rel="canonical" href="https://lugarly.com/features" />

      <div class="min-h-screen bg-background text-foreground">
        <div class="mx-auto max-w-3xl px-4 py-14 sm:py-20">
          <h1 class="font-display text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            How Lugarly works
          </h1>
          <p class="mt-6 text-lg leading-relaxed text-muted-foreground">
            Tell Lugarly where you are going and what you like. It suggests restaurants, hotels and
            things to do, and plans the days.
          </p>

          <dl class="mt-12 divide-y divide-border border-y border-border">
            <For each={FEATURES}>
              {(feature) => (
                <div class="grid gap-2 py-6 sm:grid-cols-[14rem_1fr] sm:gap-8">
                  <dt class="font-display text-xl font-semibold">{feature.title}</dt>
                  <dd class="leading-relaxed text-muted-foreground">{feature.body}</dd>
                </div>
              )}
            </For>
          </dl>

          <div class="mt-12 flex flex-col gap-3 sm:flex-row">
            <Button as="a" href="/auth/signup" size="lg">
              Create a free account
            </Button>
            <Button as="a" href="/pricing" variant="outline" size="lg">
              See pricing
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
