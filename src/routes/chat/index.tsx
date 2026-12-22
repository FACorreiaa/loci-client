import {
  For,
  Match,
  Show,
  Switch,
  createSignal,
  createEffect,
  createMemo,
  onFlush,
} from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { lazyChunk } from "~/lib/lazyChunk";
import { Loader2, MapPin } from "~/ui/icons";
import {
  ChatHeader,
  ChatInput,
  ChatQuickPrompts,
  ChatSidebar,
  StandingTasksList,
  WatchProposalCard,
  type QuickPrompt,
} from "~/components/chat";
import ChatMessage from "~/components/chat/ChatMessage";
import TripActionCard from "~/components/chat/TripActionCard";
import {
  BoundTripActionCard,
  TripEditCard,
  TripNotice,
  TripPickCard,
} from "~/components/chat/LazyTripCards";
import HotelComparisonCard from "~/components/chat/LazyHotelComparisonCard";
import { useChat } from "~/lib/hooks/useChat";
import { getChatSessionSummary } from "~/lib/api/llm";
import { clearHandoff, pendingHandoff } from "~/lib/assistant/open-state";
import { tripKeys, useTrip } from "~/lib/api/trips";
import { useSearchParams } from "@solidjs/router";
const DetailedItemModal = lazyChunk(() => import("~/components/DetailedItemModal"));

const QUICK_PROMPTS: QuickPrompt[] = [
  {
    id: "1",
    text: "Hidden gems in Paris",
    description: "Discover off-the-beaten-path spots",
    domain: "general",
  },
  {
    id: "2",
    text: "Best food markets in Italy",
    description: "Authentic local markets and food",
    domain: "dining",
  },
  {
    id: "3",
    text: "Weekend: Évora or Beja from Porto",
    description: "Compare two cities for a short trip",
    domain: "general",
  },
  {
    id: "4",
    text: "3-day cultural tour of Rome",
    description: "Museums, history, and architecture",
    domain: "itinerary",
  },
  {
    id: "5",
    text: "Family weekend in Amsterdam",
    description: "Kid-friendly activities and places",
    domain: "activities",
  },
  {
    id: "6",
    text: "Photogenic spots in Santorini",
    description: "Calm viewpoints and walking routes",
    domain: "general",
  },
  {
    id: "7",
    text: "Nightlife in Berlin",
    description: "Bars, clubs, and evening culture",
    domain: "activities",
  },
];

export default function ChatPage() {
  // /chat?trip=<id> is a chat about that trip: its turns propose changes to it.
  const [search] = useSearchParams();
  // A memo, so the effect below only runs when the trip itself changes.
  const tripId = createMemo(() =>
    typeof search.trip === "string" && search.trip ? search.trip : undefined,
  );
  const tripQuery = useTrip(tripId);
  const chat = useChat({ tripId });
  const queryClient = useQueryClient();
  // Another trip (or none) is another conversation: its cards would apply to
  // the wrong trip's version.
  createEffect(
    () => tripId(),
    () => {
      chat.newChat();
    },
    { defer: true },
  );
  // /chat?sessionId=<id> opens that conversation. A hotel comparison has no
  // results page of its own, so when it finishes while nobody is watching,
  // its notification and toast link here. Opened once per id, so picking
  // another conversation in the sidebar is not undone when the list refetches.
  //
  // The sidebar list is built from model calls, and a comparison makes none
  // that are filed under its session, so it is never in that list: once the
  // list has loaded without it, the session is fetched by id.
  const linkedSessionId = () =>
    typeof search.sessionId === "string" && search.sessionId ? search.sessionId : undefined;
  let openedLinked: string | undefined;
  createEffect(
    () =>
      [linkedSessionId(), chat.sessions(), chat.chatSessionsQuery.isFetching] as [
        string | undefined,
        ReturnType<typeof chat.sessions>,
        boolean,
      ],
    ([id, list, fetching]) => {
      if (!id || id === openedLinked) return;
      const found = list.find((s: { id?: string }) => s.id === id);
      if (found) {
        openedLinked = id;
        chat.loadSession(found);
        return;
      }
      if (fetching) return;
      openedLinked = id;
      getChatSessionSummary(id)
        .then((session) => {
          if (session && linkedSessionId() === id) chat.loadSession(session);
        })
        .catch(() => {
          /* not theirs, gone, or offline: stay on a fresh chat */
        });
    },
  );
  // Ask Loci sent something to plan. If a search is still running here it waits
  // for that one, as sendMessage would otherwise drop it without a word.
  createEffect(
    () => (chat.isLoading() ? undefined : pendingHandoff()),
    (query) => {
      if (!query) return;
      clearHandoff();
      chat.newChat();
      chat.setCurrentMessage(query);
      // sendMessage reads the composer and the session id back from signals,
      // and those writes are only visible once this flush has landed.
      onFlush(() => {
        void chat.sendMessage();
      });
    },
  );
  const [selectedItem, setSelectedItem] = createSignal<any>(null);
  const [showDetailModal, setShowDetailModal] = createSignal(false);
  const [sidebarOpen, setSidebarOpen] = createSignal(false);

  let scrollRef: HTMLDivElement | undefined;
  const [atBottom, setAtBottom] = createSignal(true);

  const onScroll = () => {
    if (!scrollRef) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollRef;
    setAtBottom(scrollHeight - scrollTop - clientHeight < 80);
  };

  // Auto-scroll to the newest content while streaming, unless the user scrolled up.
  createEffect(
    () => {
      chat.messages();
      chat.streamingSession();
      chat.streamProgress();
      return atBottom();
    },
    (pinned) => {
      if (pinned && scrollRef) {
        const el = scrollRef;
        queueMicrotask(() => el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }));
      }
    },
  );

  const handleItemClick = (item: any, type: string) => {
    setSelectedItem({ ...item, type });
    setShowDetailModal(true);
  };

  const handleKeyPress = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void chat.sendMessage();
    }
  };

  const useQuickPrompt = (prompt: QuickPrompt) => {
    chat.setCurrentMessage(prompt.text);
    // sendMessage reads the composer back from its signal, which only shows
    // this write once the flush has landed.
    onFlush(() => {
      void chat.sendMessage();
    });
  };

  return (
    <div class="min-h-screen flex flex-col lg:flex-row relative overflow-hidden">
      <ChatSidebar
        sessions={chat.sessions()}
        isLoading={chat.chatSessionsQuery.isLoading}
        isError={chat.chatSessionsQuery.isError}
        selectedSession={chat.selectedSession()}
        activeProfile={chat.activeProfileName()}
        profiles={chat.profiles()}
        showProfileSelector={chat.showProfileSelector()}
        open={sidebarOpen()}
        onClose={() => setSidebarOpen(false)}
        onNewChat={() => {
          chat.newChat();
          setSidebarOpen(false);
        }}
        onLoadSession={(s) => {
          chat.loadSession(s);
          setSidebarOpen(false);
        }}
        onProfileChange={chat.selectProfileByName}
        onToggleProfileSelector={() => chat.setShowProfileSelector(!chat.showProfileSelector())}
        onRefetch={() => chat.chatSessionsQuery.refetch()}
        isSessionLoading={chat.isLoading()}
        standingTasks={<StandingTasksList />}
      />

      {/* Main Chat Area */}
      {/* Main Chat Area — full-bleed Muse canvas. The header floats over the
          transcript; pt-[176px] is the contract's transcript top inset (≈150, plus room for the name pill), which
          clears the 110px avatar and its name pill. */}
      <div class="flex-1 flex flex-col order-1 lg:order-2 relative z-10 min-w-0 bg-[var(--muse-canvas)] text-[var(--muse-text)]">
        <ChatHeader
          name="Lugarly"
          status={chat.muse().status}
          phase={chat.muse().phase}
          onNewChat={chat.newChat}
          onToggleSidebar={() => setSidebarOpen(true)}
        />

        {/* Messages */}
        <div
          ref={scrollRef}
          onScroll={onScroll}
          class="flex-1 overflow-y-auto px-3 pb-4 pt-[176px] sm:px-4"
        >
          <div class="max-w-3xl mx-auto space-y-3 sm:space-y-4">
            <Show when={tripId() ? tripQuery.data : undefined}>
              {(t) => (
                <div
                  class="rounded-xl border border-primary/30 bg-primary/5 px-4 py-2 text-sm"
                  data-testid="chat-trip-banner"
                >
                  Planning{" "}
                  <a
                    href={`/trips/${t().id}`}
                    class="font-medium underline-offset-2 hover:underline"
                  >
                    {t().title}
                  </a>
                  <Show
                    when={t().owner}
                    fallback={<>. Ask for dates, hotels, places to add or swap, or flights.</>}
                  >
                    . Ask for places to add, swap or move: they go to {t().owner?.displayName} as
                    suggestions.
                  </Show>
                </div>
              )}
            </Show>
            <For each={chat.messages()}>
              {(message) => (
                <Switch
                  fallback={
                    <ChatMessage
                      message={message}
                      expanded={chat.expandedResults().has(message.id)}
                      onToggle={chat.toggleResultExpansion}
                      onItemClick={handleItemClick}
                      onSave={chat.saveMessage}
                      onShare={chat.shareMessage}
                    />
                  }
                >
                  <Match when={message.type === "hotel-report" && message.hotelReport}>
                    {(report) => (
                      <HotelComparisonCard
                        report={report()}
                        source="chat"
                        proposal={message.stayProposal}
                        // Only the trip this chat is about is held here; for any
                        // other the card reads the trip itself before applying.
                        tripVersion={
                          tripQuery.data && tripQuery.data.id === message.stayProposal?.tripId
                            ? tripQuery.data.version
                            : undefined
                        }
                        added={message.stayAdded}
                        onAdded={(added, trip) => chat.settleHotelReport(message.id, added, trip)}
                        onConflict={(id) =>
                          queryClient.invalidateQueries({ queryKey: tripKeys.detail(id) })
                        }
                        // Into the composer, not sent: the report stays on screen.
                        onPlanTrip={(query) => chat.setCurrentMessage(query)}
                      />
                    )}
                  </Match>
                  <Match when={message.type === "trip-edit" && message.tripEdit}>
                    {(view) => (
                      <TripEditCard
                        view={view()}
                        searchedInstead={message.searchedInstead}
                        onSearchInstead={() => chat.searchInstead(message.id)}
                      />
                    )}
                  </Match>
                  <Match when={message.type === "trip-pick" && message.tripPick}>
                    {(pick) => (
                      <TripPickCard
                        title={pick().title}
                        candidates={pick().candidates}
                        pickedTripId={pick().pickedTripId}
                        onPick={(id) => chat.pickTrip(message.id, id)}
                      />
                    )}
                  </Match>
                  <Match when={message.type === "notice" && message.notice}>
                    {(notice) => (
                      <TripNotice
                        notice={notice()}
                        searchedInstead={message.searchedInstead}
                        onSearchInstead={() => chat.searchInstead(message.id)}
                        onRetry={() => chat.retry(message.id)}
                      />
                    )}
                  </Match>
                  <Match
                    when={
                      message.type === "trip-action" &&
                      message.tripAction?.tripId !== tripQuery.data?.id &&
                      message.tripAction
                    }
                  >
                    {(proposal) => (
                      // A proposal for a trip this chat does not hold reads that trip itself.
                      <BoundTripActionCard
                        proposal={proposal()}
                        onApplied={(trip, confirmation) =>
                          chat.applyTripAction(message.id, trip, confirmation)
                        }
                        onDismissed={() => chat.dismissTripAction(message.id)}
                      />
                    )}
                  </Match>
                  <Match when={message.type === "trip-action" && message.tripAction}>
                    {(proposal) => (
                      <TripActionCard
                        proposal={proposal()}
                        baseVersion={tripQuery.data?.version}
                        suggestion={!!tripQuery.data?.owner}
                        onConflict={(id) =>
                          queryClient.invalidateQueries({ queryKey: tripKeys.detail(id) })
                        }
                        onApplied={(trip, confirmation) =>
                          chat.applyTripAction(message.id, trip, confirmation)
                        }
                        onDismissed={() => chat.dismissTripAction(message.id)}
                      />
                    )}
                  </Match>
                  <Match when={message.type === "watch-proposal" && message.watchProposal}>
                    {(proposal) => (
                      <WatchProposalCard
                        proposal={proposal()}
                        sessionId={chat.watchSessionId()}
                        onCreated={(confirmation) =>
                          chat.confirmStandingTask(message.id, confirmation)
                        }
                        onDismiss={() => chat.dismissStandingTask(message.id)}
                      />
                    )}
                  </Match>
                </Switch>
              )}
            </For>

            {/* Loading indicator with streaming progress */}
            <Show when={chat.isLoading()}>
              <div class="flex justify-start" aria-live="polite">
                <div class="max-w-[94%] rounded-[24px] bg-[var(--muse-agent-bubble)] px-4 py-2.5 text-[var(--muse-text)]">
                  <div class="flex items-center gap-1 sm:gap-2 text-muted-foreground mb-2">
                    <Loader2 class="w-3 h-3 sm:w-4 sm:h-4 animate-spin flex-shrink-0" />
                    <span class="text-xs sm:text-sm">
                      {chat.streamProgress() || "Processing your request..."}
                    </span>
                  </div>
                  <Show when={chat.streamingSession()}>
                    <div class="text-xs text-muted-foreground space-y-1">
                      <div class="flex items-center gap-1 sm:gap-2">
                        <span class="inline-block w-2 h-2 bg-accent rounded-full flex-shrink-0 animate-pulse motion-reduce:animate-none" />
                        <span class="truncate">Domain: {chat.streamingSession()?.domain}</span>
                      </div>
                      <Show when={chat.streamingSession()?.city}>
                        <div class="flex items-center gap-1 sm:gap-2">
                          <MapPin class="w-3 h-3 flex-shrink-0" />
                          <span class="truncate">City: {chat.streamingSession()?.city}</span>
                        </div>
                      </Show>
                    </div>
                  </Show>
                </div>
              </div>
            </Show>

            {/* Quick Prompts */}
            <Show when={chat.messages().length <= 1 && !chat.isLoading()}>
              <ChatQuickPrompts prompts={QUICK_PROMPTS} onSelect={useQuickPrompt} />
            </Show>
          </div>
        </div>

        <ChatInput
          value={chat.currentMessage()}
          isLoading={chat.isLoading()}
          onInput={chat.setCurrentMessage}
          onSend={chat.sendMessage}
          onStop={chat.stopStreaming}
          onKeyPress={handleKeyPress}
          onListeningChange={chat.setComposerFocused}
        />
      </div>

      <DetailedItemModal
        item={selectedItem()}
        isOpen={showDetailModal()}
        onClose={() => {
          setShowDetailModal(false);
          setSelectedItem(null);
        }}
      />
    </div>
  );
}
