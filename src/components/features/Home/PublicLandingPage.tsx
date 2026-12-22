import { createSignal, onSettled, For, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { ArrowRight, Loader2 } from "~/ui/icons";
import { useUserLocation } from "~/contexts/LocationContext";
import { prefersReducedMotion } from "~/lib/hooks/useInView";
import { detectDomain } from "~/lib/api/llm";
import { startErrorMessage } from "~/lib/errors";
import { createStreamingSession, getDomainRoute, streamingService } from "~/lib/chat-stream";
import SvgGlobe from "./landing/SvgGlobe";
import HowItWorks from "./landing/HowItWorks";
import WhatItFinds from "./landing/WhatItFinds";
import AgentSection from "./landing/AgentSection";
import FinalCta from "./landing/FinalCta";
import AppButtons from "./landing/AppButtons";
import MascotScene from "~/components/brand/MascotScene";
import Mascot3D from "~/components/brand/Mascot3DSlot";
import "~/styles/landing.css";

const examplePrompts = [
  "2 days · Porto · wine",
  "Kyoto · temples + coffee",
  "Braga · slow morning",
];

export default function PublicLandingPage() {
  const navigate = useNavigate();
  const { userLocation } = useUserLocation();
  const [message, setMessage] = createSignal("");
  const [isLoading, setIsLoading] = createSignal(false);
  const [searchError, setSearchError] = createSignal("");

  let railRef: HTMLDivElement | undefined;
  let fillRef: HTMLDivElement | undefined;

  onSettled(() => {
    const reduce = prefersReducedMotion();
    const marks = Array.from(document.querySelectorAll<HTMLElement>(".route-stop-mark"));

    const onScroll = () => {
      if (!railRef || !fillRef) return;
      const box = railRef.getBoundingClientRect();
      if (!reduce) {
        // The line starts at the first marker, below the top of the rail.
        const start = fillRef.offsetTop;
        const length = box.height - start;
        const progress = Math.min(
          1,
          Math.max(0, (window.innerHeight * 0.55 - box.top - start) / length),
        );
        fillRef.style.height = `${progress * length}px`;
      }
      for (const m of marks) {
        if (m.getBoundingClientRect().top < window.innerHeight * 0.62) {
          m.parentElement?.classList.add("is-lit");
        }
      }
    };

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  });

  // `override` is the text a chip just wrote: the signal write is still staged
  // when the search starts, so reading `message()` there would see the old box.
  const runSearch = async (override?: string) => {
    const query = (override ?? message()).trim();
    if (!query) {
      setSearchError("Tell Lugarly where you're headed first.");
      return;
    }
    if (isLoading()) return;
    setSearchError("");
    setIsLoading(true);

    try {
      const domain = detectDomain(query);
      const session = createStreamingSession(domain);
      session.query = query;
      sessionStorage.setItem("currentStreamingSession", JSON.stringify(session));

      streamingService.startStream(
        {
          // Not a profile id. Empty lets the server fall back to the default
          // profile instead of silently failing to parse this.
          profileId: "",
          message: query,
          userLocation: userLocation()
            ? { userLat: userLocation()!.latitude, userLon: userLocation()!.longitude }
            : undefined,
        },
        {
          session,
          // Leave for the results page the moment the server names the
          // session. The stream keeps running on the service singleton; the
          // destination binds to it through the live store and fills in as
          // events land. Waiting for `complete` here meant a blank search bar
          // for the whole generation.
          onStart: (started) => {
            setIsLoading(false);
            navigate(getDomainRoute(started.domain, started.sessionId, started.city));
          },
          onProgress: (updated) =>
            sessionStorage.setItem("currentStreamingSession", JSON.stringify(updated)),
          onComplete: () => {
            // The service records the finished session; nothing left to do
            // here — this component has usually unmounted by now.
            setIsLoading(false);
          },
          onError: (error) => {
            console.error("Free streaming error:", error);
            setIsLoading(false);
            // The concurrent-search cap says what to do; say it verbatim.
            setSearchError(
              startErrorMessage(error, "That didn't go through. Try again in a moment."),
            );
          },
        },
      );
    } catch (error) {
      console.error("Error starting free chat:", error);
      setIsLoading(false);
      navigate("/auth/signin");
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runSearch();
    }
  };

  const prefill = (prompt: string) => {
    setMessage(prompt);
    void runSearch(prompt);
  };

  return (
    <div class="relative min-h-screen bg-background text-foreground">
      <div class="contour-grid pointer-events-none absolute inset-0" aria-hidden="true" />

      {/* HERO — copy, the search funnel and the store row on one side, the
          approved brand scene on the other. The scene is the 2026-10 art
          itself (the mascot over a city at dusk), cropped, not a mock-up of
          the product. Width and height are set so it cannot shift layout,
          and it is AVIF/WebP at two widths. */}
      <section aria-labelledby="landing-hero-heading" class="landing-hero pt-12 sm:pt-16">
        <div class="relative z-10 mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
          <div class="flex flex-col items-center text-center lg:items-start lg:text-left">
            <a href="#how" class="hero-pill">
              <span class="hero-pill-dot" aria-hidden="true" />
              Lugarly · cities, with friends
              <ArrowRight class="hero-pill-arrow" aria-hidden="true" />
            </a>
            <h1
              id="landing-hero-heading"
              class="font-display mt-6 text-[2.75rem] font-semibold leading-[1.02] tracking-[-0.03em] sm:text-6xl lg:text-[4.25rem]"
            >
              Explore your <span class="hero-accent">way</span>.
            </h1>
            <p class="mt-5 max-w-[34rem] text-base text-balance text-muted-foreground sm:text-lg">
              Plan a trip in one sentence, walk it stop by stop, and collect the places you've
              really been — with your friends along for the route.
            </p>

            <div class="mt-8 w-full max-w-xl">
              <div
                class={[
                  "flex items-center gap-3 rounded-2xl border border-border bg-card p-2.5 pl-4 text-left shadow-sm transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30",
                  { "opacity-70": isLoading() },
                ]}
              >
                <input
                  type="text"
                  value={message()}
                  onInput={(e) => setMessage(e.currentTarget.value)}
                  onKeyDown={onKeyDown}
                  disabled={isLoading()}
                  placeholder="Where to? Try 'three chill days in Lisbon for food and views'"
                  aria-label="Describe your trip"
                  aria-invalid={searchError() ? "true" : undefined}
                  aria-describedby={searchError() ? "landing-search-error" : undefined}
                  class="min-w-0 flex-1 bg-transparent text-[0.98rem] outline-none placeholder:text-muted-foreground"
                />
                <button
                  type="button"
                  onClick={() => void runSearch()}
                  disabled={isLoading()}
                  aria-label="Plot this trip"
                  class="grid h-10 w-10 flex-none place-items-center rounded-xl bg-primary text-primary-foreground transition hover:bg-primary/90 active:scale-[0.98] disabled:opacity-60"
                >
                  <Show
                    when={!isLoading()}
                    fallback={<Loader2 class="h-[18px] w-[18px] animate-spin" />}
                  >
                    <ArrowRight class="h-[18px] w-[18px]" />
                  </Show>
                </button>
              </div>
              <Show when={searchError()}>
                <p id="landing-search-error" role="alert" class="mt-2 text-sm text-destructive">
                  {searchError()}
                </p>
              </Show>

              <div class="mt-3.5 flex flex-wrap justify-center gap-2 lg:justify-start">
                <For each={examplePrompts}>
                  {(p, i) => (
                    <button
                      type="button"
                      onClick={() => prefill(p)}
                      disabled={isLoading()}
                      // Two fit on one phone row and beside the scene on a
                      // desktop; a third would wrap onto a row of its own.
                      class={[
                        "font-coord rounded-full border border-border bg-background/70 px-2.5 py-1.5 text-[0.7rem] text-muted-foreground sm:px-3 sm:text-xs transition hover:border-primary hover:text-foreground",
                        { "hidden sm:inline-block lg:hidden": i() >= 2 },
                      ]}
                    >
                      {p}
                    </button>
                  )}
                </For>
              </div>
            </div>

            <AppButtons class="mt-8" />
          </div>

          <figure class="hero-scene">
            <picture>
              <source
                type="image/avif"
                srcset="/images/hero/explore-day-640.avif 640w, /images/hero/explore-day-936.avif 936w"
                sizes="(min-width: 1024px) 34rem, 92vw"
              />
              <img
                src="/images/hero/explore-day-936.webp"
                srcset="/images/hero/explore-day-640.webp 640w, /images/hero/explore-day-936.webp 936w"
                sizes="(min-width: 1024px) 34rem, 92vw"
                width="936"
                height="1024"
                fetchpriority="high"
                decoding="async"
                alt="The Lugarly app showing a day in Barcelona stop by stop, with the Lugarly explorer standing beside it"
              />
            </picture>
          </figure>
        </div>
      </section>

      <main class="relative mx-auto max-w-[1160px] px-6">
        <div class="route-grid">
          {/* route spine */}
          <div class="route-rail" ref={railRef} aria-hidden="true">
            <div class="route-fill" ref={fillRef} />
          </div>

          <div class="min-w-0">
            <HowItWorks />
            <WhatItFinds />

            {/* The mascot, below the fold on purpose.
                The hero's headline is the LCP element and the card wall is
                plain HTML/CSS, and putting a
                WebGL canvas there would put a dependency on the critical path
                of the one route audited at performance >= 0.95. Here it costs
                nothing until someone scrolls to it, and it is the moment the
                page stops explaining and just says hello. */}
            <section aria-labelledby="landing-mascot-heading" class="route-stop">
              <span class="route-stop-mark" aria-hidden="true" />
              <div class="mx-auto flex w-full max-w-4xl flex-col-reverse items-center gap-8 sm:flex-row sm:gap-12">
                {/* BRD-001: the 3D model when the build carries
                    a model URL, the 2.5D scene otherwise. Never both — one
                    WebGL context per page. A constant, not <Show>, so production
                    builds drop the 3D branch entirely. */}
                {import.meta.env.VITE_MASCOT_3D_URL ? (
                  <Mascot3D
                    class="h-56 flex-none sm:h-72"
                    sizes="(min-width: 640px) 216px, 168px"
                  />
                ) : (
                  <MascotScene class="h-56 w-44 flex-none sm:h-72 sm:w-56" />
                )}
                <div class="max-w-sm">
                  <p class="font-coord text-[0.66rem] uppercase tracking-[0.12em] text-muted-foreground">
                    Your guide
                  </p>
                  <h2 id="landing-mascot-heading" class="mt-3 text-3xl leading-tight sm:text-4xl">
                    Someone who has already read the map.
                  </h2>
                  <p class="mt-4 text-sm leading-6 text-muted-foreground">
                    Lugarly reads the reviews, the opening hours, and the walk between one place and
                    the next, so the plan you get is one you can actually follow.
                  </p>
                </div>
              </div>
            </section>

            {/* Reach. Pure SVG, no WebGL and no Mapbox chunk — `/` is audited
                at performance >= 0.95 as a hard error, and the map bundle is
                ~1.9 MB raw. This is a second, wider statement further down
                the page. */}
            <section
              aria-labelledby="landing-globe-heading"
              class="mx-auto flex w-full max-w-5xl flex-col items-center gap-8 pt-24 md:flex-row md:justify-between"
            >
              <div class="max-w-sm">
                <p class="font-coord text-[0.66rem] uppercase tracking-[0.12em] text-muted-foreground">
                  Anywhere you're going
                </p>
                <h2 id="landing-globe-heading" class="mt-3 text-3xl leading-tight sm:text-4xl">
                  One city or six, across a weekend or a month.
                </h2>
                <p class="mt-4 text-sm leading-6 text-muted-foreground">
                  Lugarly plans routes between real places, works out the legs between them, and
                  keeps the whole thing editable.
                </p>
              </div>
              <SvgGlobe />
            </section>

            <AgentSection />
            <FinalCta />
          </div>
        </div>
      </main>
    </div>
  );
}
