import { createMemo, createSignal, For, Show } from "solid-js";
import { Title, Meta } from "@solidjs/meta";
import { useParams } from "@solidjs/router";
import { Lock, MapPin } from "~/ui/icons";
import { Button } from "~/ui/button";
import UserAvatar from "~/components/social/UserAvatar";
import FollowButton from "~/components/social/FollowButton";
import Showcase from "~/components/achievements/Showcase";
import FriendTripCard from "~/components/social/FriendTripCard";
import { useBlockUser, usePublicProfile } from "~/lib/api/social";
import { useUserTrips } from "~/lib/api/trips";
import { useUserRankings } from "~/lib/api/ranking";
import { groupByCity } from "~/lib/ranking/flow";
import RankedList from "~/components/ranking/RankedList";
import { useAuthGate } from "~/lib/auth/useAuthGate";

const memberSince = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : undefined;

/** Someone's travel profile: who they are, where they've been, what they share. */
export default function UserProfilePage() {
  const params = useParams<{ username: string }>();
  const profileQuery = usePublicProfile(() => params.username);
  const profile = () => (profileQuery.isSuccess ? profileQuery.data : undefined);
  // A private account the caller does not follow shows its card and counts only.
  const tripsQuery = useUserTrips(() => (profile()?.canView ? profile()?.user.id : undefined));
  const canSeeRankings = () =>
    profile()?.relationship === "friends" || profile()?.relationship === "self";
  const rankingsQuery = useUserRankings(() => profile()?.user.id, canSeeRankings);
  const cityRankings = createMemo(() => groupByCity(rankingsQuery.data ?? []));
  const trips = () => (tripsQuery.isSuccess ? tripsQuery.data : undefined);
  const block = useBlockUser();
  const [confirmBlock, setConfirmBlock] = createSignal(false);

  const gate = useAuthGate();
  const canBlock = () => {
    if (!gate()) return false;
    const r = profile()?.relationship;
    return r !== undefined && r !== "self" && r !== "blocked" && r !== "unknown";
  };

  return (
    <main class="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <Title>{`${profile()?.user.displayName ?? `@${params.username}`} · Lugarly`}</Title>
      <Meta name="robots" content="noindex" />

      <Show when={profileQuery.isError}>
        <section class="loci-card mx-auto max-w-lg p-8 text-center">
          <h1 class="text-2xl">No traveller by that name</h1>
          <p class="mt-2 text-muted-foreground">
            Check the username, or ask them for their invite link.
          </p>
          <Button as="a" href="/" class="mt-6">
            Go home
          </Button>
        </section>
      </Show>

      <Show when={profile()}>
        {(p) => (
          <>
            <section class="loci-card flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:text-left">
              <UserAvatar user={p().user} size="lg" />
              <div class="min-w-0 flex-1">
                <h1 class="text-2xl">{p().user.displayName}</h1>
                <p class="inline-flex items-center gap-1.5 text-muted-foreground">
                  @{p().user.username}
                  <Show when={p().isPrivate}>
                    <Lock class="h-3.5 w-3.5" aria-label="Private account" />
                  </Show>
                </p>
                <p class="mt-1 flex flex-wrap justify-center gap-x-3 text-sm text-muted-foreground sm:justify-start">
                  <Show when={p().user.homeCity}>
                    <span class="inline-flex items-center gap-1">
                      <MapPin class="h-3.5 w-3.5" aria-hidden="true" />
                      {p().user.homeCity}
                    </span>
                  </Show>
                  <Show when={memberSince(p().memberSince)}>
                    {(d) => <span>On Lugarly since {d()}</span>}
                  </Show>
                </p>
              </div>
              <div class="flex shrink-0 flex-col items-center gap-2 sm:items-end">
                <FollowButton user={p().user} edge={p().edge} />
                <Show when={p().edge.followsYou && p().edge.state !== "self"}>
                  <span class="text-xs text-muted-foreground">Follows you</span>
                </Show>
                <Show when={canBlock()}>
                  <button
                    type="button"
                    class="text-xs text-muted-foreground hover:text-destructive"
                    disabled={block.isPending}
                    onClick={() =>
                      confirmBlock() ? block.mutate(p().user.id) : setConfirmBlock(true)
                    }
                    onBlur={() => setConfirmBlock(false)}
                  >
                    {confirmBlock() ? "Block — they won't be able to find you" : "Block"}
                  </button>
                </Show>
              </div>
            </section>

            <dl class="my-6 grid grid-cols-3 gap-3 sm:grid-cols-6">
              <For
                each={
                  [
                    ["Followers", p().stats.followers],
                    ["Following", p().stats.following],
                    ["Friends", p().stats.friends],
                    ["Cities", p().stats.cities],
                    ["Countries", p().stats.countries],
                    ["Achievements", p().stats.achievements],
                  ] as const
                }
              >
                {([label, value]) => (
                  <div class="loci-card p-4 text-center">
                    <dd class="text-2xl font-semibold">{value}</dd>
                    <dt class="font-coord mt-1 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                      {label}
                    </dt>
                  </div>
                )}
              </For>
            </dl>

            <Show
              when={p().canView}
              fallback={
                <section class="loci-card p-8 text-center">
                  <Lock class="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
                  <h2 class="mt-3 text-lg font-medium">This account is private</h2>
                  <p class="mt-1 text-sm text-muted-foreground">
                    Follow {p().user.displayName} to see their trips and achievements once they
                    approve.
                  </p>
                </section>
              }
            >
              <Show when={p().showcase.length}>
                <h2 class="mb-3 text-lg font-medium">Achievements</h2>
                <div class="mb-8">
                  <Showcase items={p().showcase} />
                </div>
              </Show>

              <h2 class="mb-3 text-lg font-medium">Trips</h2>
              <Show
                when={trips()?.length}
                fallback={
                  <p class="py-8 text-center text-sm text-muted-foreground">
                    {tripsQuery.isLoading
                      ? "Loading…"
                      : p().relationship === "friends" || p().relationship === "self"
                        ? "No shared trips yet."
                        : "No public trips. Friends see the trips shared with friends."}
                  </p>
                }
              >
                <div class="grid gap-4 sm:grid-cols-2">
                  <For each={trips()}>{(t) => <FriendTripCard trip={t} />}</For>
                </div>
              </Show>

              {/* Rankings are friends-only; the server refuses anyone else. */}
              <Show when={canSeeRankings() && cityRankings().length > 0}>
                <h2 class="mb-3 mt-8 text-lg font-medium">Their top places</h2>
                <div class="grid gap-4 sm:grid-cols-2">
                  <For each={cityRankings()}>
                    {(group) => <RankedList title={group.city} places={group.places} />}
                  </For>
                </div>
              </Show>
            </Show>
          </>
        )}
      </Show>
    </main>
  );
}
