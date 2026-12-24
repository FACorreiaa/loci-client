import { For } from "solid-js";
import { Title, Meta } from "@solidjs/meta";

interface Phase {
  title: string;
  status: "completed" | "in-progress" | "planned";
  features: string[];
}

const STATUS_LABEL: Record<Phase["status"], string> = {
  completed: "Done",
  "in-progress": "In progress",
  planned: "Planned",
};

export default function Roadmap() {
  const phases: Phase[] = [
    {
      title: "MVP Foundation",
      status: "completed",
      features: [
        "Gemini-powered recommendation engine",
        "Interactive map & routing",
        "User accounts & basic bookmarks",
        "Itinerary personalization",
      ],
    },
    {
      title: "Enhanced Intelligence",
      status: "in-progress",
      features: [
        "Vector database (pgvector) context",
        "Speech-to-text hands-free planning",
        "PDF/Markdown itinerary downloads",
        "Premium subscription tier",
      ],
    },
    {
      title: "Global Scale",
      status: "planned",
      features: [
        "Native iOS & Android Apps",
        "Collaborative trip planning",
        "Offline maps & guides",
        "Community curated lists",
      ],
    },
  ];

  return (
    <>
      <Title>Product Roadmap - Lugarly</Title>
      <Meta name="description" content="Explore Lugarly's product roadmap and vision." />

      <div class="min-h-screen bg-background text-foreground">
        <div class="mx-auto max-w-3xl px-4 py-14 sm:py-20">
          <h1 class="font-display text-4xl font-semibold tracking-tight sm:text-5xl">Roadmap</h1>
          <ol class="mt-10 divide-y divide-border border-y border-border">
            <For each={phases}>
              {(phase) => (
                <li class="grid gap-2 py-6 sm:grid-cols-[8rem_1fr] sm:gap-8">
                  <span class="text-sm text-muted-foreground">{STATUS_LABEL[phase.status]}</span>
                  <div>
                    <h2 class="text-xl font-semibold">{phase.title}</h2>
                    <ul class="mt-3 list-disc space-y-1.5 pl-5 text-muted-foreground">
                      <For each={phase.features}>{(feature) => <li>{feature}</li>}</For>
                    </ul>
                  </div>
                </li>
              )}
            </For>
          </ol>
        </div>
      </div>
    </>
  );
}
