import { createMemo, createSignal, type Component } from "solid-js";
import ChatInterface, { type ChatInterfaceMessage } from "~/components/ui/ChatInterface";
import TripActionCard from "~/components/chat/TripActionCard";
import HotelComparisonCard from "~/components/chat/LazyHotelComparisonCard";
import {
  BoundTripActionCard,
  TripEditCard,
  TripNotice,
  TripPickCard,
} from "~/components/chat/LazyTripCards";
import { useNavigate } from "@solidjs/router";
import { sendToPlanner } from "~/lib/assistant/open-state";
import { useChat, type ChatMessage } from "~/lib/hooks/useChat";
import { sendOnEnter, type FloatingChatProps, type FloatingChatTrip } from "./FloatingChat";

/**
 * Follow-ups about the trip: an AI edit applied to it, or a change to confirm
 * on a card.
 */
const TripChat: Component<FloatingChatProps & { trip: FloatingChatTrip }> = (props) => {
  const chat = useChat({
    tripId: () => props.trip.id,
    embedded: true,
    // On apply and on Undo. Only this page's trip is the page's business.
    onTripEdited: (trip) => {
      if (trip.id === props.trip.id) props.onTripChanged?.(trip, "trip_edit");
    },
  });
  const [showChat, setShowChat] = createSignal(false);
  const navigate = useNavigate();

  /** The edit, pick or notice card a trip turn left in the thread, if this is one. */
  const tripTurnCard = (message: ChatMessage): ChatInterfaceMessage["card"] => {
    const view = message.type === "trip-edit" ? message.tripEdit : undefined;
    if (view) {
      return () => (
        <TripEditCard
          view={view}
          searchedInstead={message.searchedInstead}
          onSearchInstead={() => chat.searchInstead(message.id)}
        />
      );
    }
    const pick = message.type === "trip-pick" ? message.tripPick : undefined;
    if (pick) {
      return () => (
        <TripPickCard
          title={pick.title}
          candidates={pick.candidates}
          pickedTripId={pick.pickedTripId}
          onPick={(id) => chat.pickTrip(message.id, id)}
        />
      );
    }
    const notice = message.type === "notice" ? message.notice : undefined;
    if (notice) {
      return () => (
        <TripNotice
          notice={notice}
          searchedInstead={message.searchedInstead}
          onSearchInstead={() => chat.searchInstead(message.id)}
          onRetry={() => chat.retry(message.id)}
        />
      );
    }
    return undefined;
  };

  const history = createMemo<ChatInterfaceMessage[]>(() =>
    chat.messages().map((message) => {
      const tripCard = tripTurnCard(message);
      if (tripCard) {
        return {
          type: "assistant" as const,
          content: message.content,
          timestamp: message.timestamp,
          card: tripCard,
        };
      }
      const proposal = message.type === "trip-action" ? message.tripAction : undefined;
      const report = message.type === "hotel-report" ? message.hotelReport : undefined;
      if (report) {
        const stay = message.stayProposal;
        return {
          type: "assistant" as const,
          content: message.content,
          timestamp: message.timestamp,
          card: () => (
            <HotelComparisonCard
              report={report}
              source="trip_chat"
              compact
              proposal={stay}
              tripVersion={stay?.tripId === props.trip.id ? props.trip.version : undefined}
              added={message.stayAdded}
              onConflict={() => props.onTripStale?.()}
              onAdded={(added, trip) => {
                chat.settleHotelReport(message.id, added, trip);
                // Only this page's trip is the page's business.
                if (added.tripId === props.trip.id) props.onTripChanged?.(trip, "chooseStay");
              }}
              // This chat is about one trip; a new one is planned in the planner.
              onPlanTrip={(query, city) => {
                sendToPlanner(query, city);
                navigate("/chat");
              }}
            />
          ),
        };
      }
      return {
        type: message.type === "user" || message.type === "error" ? message.type : "assistant",
        content: message.content,
        timestamp: message.timestamp,
        card: proposal
          ? () =>
              proposal.tripId !== props.trip.id ? (
                // A proposal for another trip: the card reads that trip itself.
                <BoundTripActionCard
                  proposal={proposal}
                  onApplied={(trip, confirmation) =>
                    chat.applyTripAction(message.id, trip, confirmation)
                  }
                  onDismissed={() => chat.dismissTripAction(message.id)}
                />
              ) : (
                <TripActionCard
                  proposal={proposal}
                  baseVersion={props.trip.version}
                  suggestion={props.trip.suggestOnly}
                  onConflict={() => props.onTripStale?.()}
                  onApplied={(trip, confirmation) => {
                    chat.applyTripAction(message.id, trip, confirmation);
                    props.onTripChanged?.(trip, proposal.action?.kind.case ?? "unknown");
                  }}
                  onDismissed={() => chat.dismissTripAction(message.id)}
                />
              )
          : undefined,
      };
    }),
  );

  return (
    <ChatInterface
      showChat={showChat()}
      setShowChat={setShowChat}
      chatMessage={chat.currentMessage()}
      setChatMessage={chat.setCurrentMessage}
      chatHistory={history()}
      isLoading={chat.isLoading()}
      sendChatMessage={() => void chat.sendMessage()}
      handleKeyPress={sendOnEnter(() => void chat.sendMessage())}
      title="Ask Lugarly"
      placeholder="Add a coffee stop on day 2, swap two stops…"
      emptyStateTitle="Change this trip in words"
      emptyStateSubtitle="Say what to add, move or drop."
      loadingMessage={chat.streamProgress() || "Thinking…"}
    />
  );
};

export default TripChat;
