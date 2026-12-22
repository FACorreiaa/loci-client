import { createMemo, createSignal, For, Show, flush } from "solid-js";
import { Meta, Title } from "@solidjs/meta";
import { useSearchParams } from "@solidjs/router";
import { Users } from "~/ui/icons";
import {
  type PendingPlace,
  type VerificationTask,
  useContributorProfile,
  useMyClaims,
  usePendingPlaces,
  useVerificationTasks,
} from "~/lib/api/place-intelligence";
import type { POI } from "~/lib/api/types";
import { flattenMyClaims, type MyClaimsPage } from "~/lib/contribute/my-claims";
import { clampPage, pageFromParam, pageOf, pageSlice } from "~/lib/contribute/paginate";
import { resolveTask } from "~/lib/contribute/task-from-place";
import { useAuth } from "~/contexts/AuthContext";
import {
  AddPlaceForm,
  ClaimForm,
  MissingPlaceCard,
  MyClaimsList,
  type ConfirmOutcome,
  PendingPlaceCard,
  TaskCard,
  TaskPager,
} from "~/components/contribute";
import { ErrorView } from "~/components/ErrorView";
import RegisterBanner from "~/components/ui/RegisterBanner";
import SectionHeader from "~/components/ui/SectionHeader";

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const revealReport = () => {
  if (window.matchMedia("(min-width: 1024px)").matches) return;
  document.getElementById("contribute-report")?.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "start",
  });
};

export default function ContributePage() {
  const { isAuthenticated } = useAuth();
  // Every one of these RPCs is authenticated, so firing them signed out buys
  // nothing but a guaranteed 401 and a skeleton that never resolves.
  const tasks = useVerificationTasks({ enabled: () => isAuthenticated() });
  const profile = useContributorProfile({ enabled: () => isAuthenticated() });
  const pendingPlaces = usePendingPlaces({ enabled: () => isAuthenticated() });
  const myClaims = useMyClaims({ enabled: () => isAuthenticated() });
  // The server-side placeholder page is null; skip it rather than crash on it.
  const myClaimPages = createMemo(() =>
    (myClaims.data?.pages ?? []).filter((page): page is MyClaimsPage => page != null),
  );
  const myClaimRows = createMemo(() => flattenMyClaims(myClaimPages()));
  const myClaimsTotal = () => myClaimPages().at(-1)?.total ?? 0;
  const [searchParams, setSearchParams] = useSearchParams();
  const [selected, setSelected] = createSignal<VerificationTask>();
  // Confirmed places leave the pending feed on the next refetch, so they are kept
  // here long enough for the scout to see what their confirmation did.
  const [confirmed, setConfirmed] = createSignal<
    Record<string, { place: PendingPlace; outcome: ConfirmOutcome }>
  >({});
  const shownPending = createMemo(() => {
    const live = pendingPlaces.data ?? [];
    const liveIds = new Set(live.map((place) => place.submissionId));
    const settled = Object.values(confirmed())
      .filter((entry) => !liveIds.has(entry.place.submissionId))
      .map((entry) => entry.place);
    return [...live, ...settled];
  });
  let listAnchor: HTMLElement | undefined;

  const allTasks = createMemo(() => tasks.data ?? []);
  const currentPage = createMemo(() =>
    clampPage(pageFromParam(searchParams.page), allTasks().length),
  );
  const visibleTasks = createMemo(() => pageSlice(allTasks(), currentPage()));

  const goToPage = (next: number) => {
    const page = clampPage(next, allTasks().length);
    setSearchParams({ page: page <= 1 ? undefined : String(page) }, { replace: true });
    listAnchor?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "nearest",
    });
  };

  const selectTask = (task: VerificationTask) => {
    setSelected(task);
    // Land the selection now: a page change below is a navigation, and a
    // navigation holds the writes made in its own frame until it settles.
    flush();
    const index = allTasks().findIndex((item) => item.poiId === task.poiId);
    if (index >= 0) {
      const page = pageOf(index);
      if (page !== currentPage()) {
        setSearchParams({ page: page <= 1 ? undefined : String(page) }, { replace: true });
      }
    }
    revealReport();
  };

  const pickMissing = (poi: POI) => {
    selectTask(resolveTask({ id: poi.id, name: poi.name }, allTasks()));
  };

  return (
    <main class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <Title>Contribute · Lugarly</Title>
      <Meta
        name="description"
        content="Confirm what algorithms miss about a place: hours, access, noise, crowds and the feel of it."
      />

      <section class="loci-hero">
        <div class="loci-hero__content grid gap-6 p-6 sm:p-8 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p class="font-coord text-[10px] uppercase tracking-[0.2em] text-hero-foreground/65">
              Local scout network
            </p>
            <h1 class="mt-3 max-w-2xl text-3xl text-hero-foreground sm:text-4xl">
              Make the field guide more true.
            </h1>
            <p class="mt-3 max-w-xl text-sm leading-6 text-hero-foreground/72">
              Confirm the useful details algorithms miss: current hours, accessibility, noise,
              crowds, and the feel of a place.
            </p>
          </div>
          <div class="grid grid-cols-3 gap-3 text-center">
            <div class="loci-hero__stat">
              <b class="block text-xl">{profile.data?.reputation || 0}</b>
              <span class="text-[10px] text-hero-foreground/60">Reputation</span>
            </div>
            <div class="loci-hero__stat">
              <b class="block text-xl">{profile.data?.submittedClaims || 0}</b>
              <span class="text-[10px] text-hero-foreground/60">Reports</span>
            </div>
            <div class="loci-hero__stat">
              <b class="block text-xl">{profile.data?.acceptedClaims || 0}</b>
              <span class="text-[10px] text-hero-foreground/60">Verified</span>
            </div>
          </div>
          <Show when={isAuthenticated()}>
            <div class="flex flex-wrap items-center gap-2 md:col-span-2">
              <For each={profile.data?.badges ?? []}>
                {(badge) => (
                  <span
                    class="rounded-full border border-hero-foreground/25 px-3 py-1 text-xs text-hero-foreground"
                    title={badge.description || undefined}
                  >
                    <b class="font-semibold">{badge.name}</b>
                    <Show when={badge.description}>
                      <span class="hidden text-hero-foreground/65 sm:inline">
                        {" "}
                        — {badge.description}
                      </span>
                    </Show>
                  </span>
                )}
              </For>
              <a
                href="#my-reports"
                class="text-xs font-semibold text-hero-foreground underline underline-offset-4 hover:text-hero-foreground/80"
              >
                My reports
              </a>
            </div>
          </Show>
        </div>
      </section>

      <Show
        when={isAuthenticated()}
        fallback={
          <div class="mt-6 grid gap-6">
            <MissingPlaceCard locked onSelect={() => undefined} />
            <RegisterBanner
              title="Sign in to scout"
              description="Field reports are tied to your account, so your reputation follows you and two scouts can be told apart."
              badge="Scouts only"
              ctaLabel="Sign in"
              icon={Users}
            />
          </div>
        }
      >
        <div class="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.85fr)] lg:items-start">
          <div class="flex flex-col gap-4 lg:col-start-2 lg:row-start-1 lg:sticky lg:top-24">
            <MissingPlaceCard
              compact={Boolean(selected())}
              activePoiId={selected()?.poiId}
              onSelect={pickMissing}
            />
            <Show when={selected()}>
              {(task) => (
                <aside id="contribute-report" class="loci-card scroll-mt-28 p-6">
                  <ClaimForm task={task()} />
                </aside>
              )}
            </Show>
            <AddPlaceForm />
          </div>

          <section class="lg:col-start-1 lg:row-start-1" ref={(el) => (listAnchor = el)}>
            <div id="my-reports" class="mb-8 scroll-mt-28">
              <SectionHeader kicker="My reports" title="What became of what you saw" size="sm" />
              <MyClaimsList
                claims={myClaimRows()}
                total={myClaimsTotal()}
                loading={myClaims.isLoading}
                error={myClaims.isError ? myClaims.error : undefined}
                hasMore={myClaims.hasNextPage}
                loadingMore={myClaims.isFetchingNextPage}
                onLoadMore={() => void myClaims.fetchNextPage()}
                onRetry={() => void myClaims.refetch()}
              />
            </div>

            <SectionHeader
              kicker="Knowledge gaps near you"
              title="Places that need a fresh look"
              action={
                <span class="hidden text-xs text-muted-foreground sm:inline">
                  Two matching reports verify a fact
                </span>
              }
            />

            <Show when={shownPending().length > 0}>
              <div class="mb-6 grid gap-3">
                <For each={shownPending()}>
                  {(place) => (
                    <PendingPlaceCard
                      place={place}
                      outcome={confirmed()[place.submissionId]?.outcome}
                      onConfirmed={(outcome) =>
                        setConfirmed((prev) => ({
                          ...prev,
                          [place.submissionId]: { place, outcome },
                        }))
                      }
                    />
                  )}
                </For>
              </div>
            </Show>

            <Show when={tasks.isError}>
              <ErrorView error={tasks.error} onRetry={() => tasks.refetch()} class="my-6" />
            </Show>

            <Show when={tasks.isLoading}>
              <div class="grid gap-3">
                <div class="h-20 animate-pulse rounded-xl bg-muted" />
                <div class="h-20 animate-pulse rounded-xl bg-muted" />
                <div class="h-20 animate-pulse rounded-xl bg-muted" />
              </div>
            </Show>

            <Show when={tasks.isSuccess && allTasks().length === 0}>
              <div class="loci-card p-8 text-center">
                <h3 class="text-lg">Nothing queued right now</h3>
                <p class="mt-2 text-sm text-muted-foreground">
                  We ask about places you have been looking at. Search for a place you know, or
                  explore a city and check back.
                </p>
                <a
                  href="/discover"
                  class="mt-4 inline-block text-sm font-semibold text-accent underline-offset-4 hover:underline"
                >
                  Discover places
                </a>
              </div>
            </Show>

            <div class="grid gap-2">
              <For each={visibleTasks()}>
                {(task) => (
                  <TaskCard
                    task={task}
                    selected={selected()?.poiId === task.poiId}
                    onSelect={selectTask}
                  />
                )}
              </For>
            </div>

            <TaskPager page={currentPage()} total={allTasks().length} onPageChange={goToPage} />
          </section>
        </div>
      </Show>
    </main>
  );
}
