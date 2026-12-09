# AI Trip Edits Phase 4a (web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Loci web app shows an AI trip edit as a card where the message was typed (chat, trip chat, dashboard box, discover box, Ask Loci), with Undo and "Search instead", and lists edits in Recents.

**Architecture:**

- **Wire:** each surface that can draw the card sends `CLIENT_CAPABILITY_TRIP_EDIT`. `chatStream.ts` maps the two new events and the two new errors.
- **Model:** a pure function turns a `TripEditPayload` into a `TripEditView`. One module owns the cache write, the highlights, the toast and the Undo state, so the card and the toast cannot disagree.
- **Surfaces:** a thread folds events into messages; a search box folds them into one `TripTurn` drawn in a panel. Both are keyed by the request id the client sent, so a replay never adds a second card.
- **Navigation:** the app never navigates on an edit.

**Tech Stack:** SolidJS 2 (`solid-js`, `@solidjs/web`, `@solidjs/router` 2), `@tanstack/solid-query` 6.0.0-rc.6, Connect-ES with `@buf/loci_loci-proto.bufbuild_es`, Vitest via `vite-plus/test` with happy-dom.

**Spec:**

- Design: `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/phase3-issue-drafts/phase4-design-web.md`. Section 2 holds the exact copy.
- Issue #195: `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/phase3-issue-drafts/phase-4.md`.
- Code facts: `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/phase3-issue-drafts/phase4-web-facts.md`.
- Live-day file list: `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/phase3-issue-drafts/livedayfiles.txt`.

Work in `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/web-trip-edit` (branch `feat/trip-edit-web`). All paths below are relative to it.

## Global Constraints

- **Proto:** bump `@buf/loci_loci-proto.bufbuild_es` to the v5.60.0 build with `pnpm buf-update`. Run `pnpm install` first, because node_modules is stale.
- **Tests:** Vitest via `vite-plus/test`. Component tests use a happy-dom docblock. Run `pnpm test`, `pnpm typecheck` and `pnpm lint`. Any task that adds UI to a budgeted route also runs `vp build && pnpm size` (as `pnpm exec vp build && pnpm size`). Don't raise `size-budget.json` before the live-day-blocked task; lazy-load the cards instead.
- **No new dependency** without a reason. Flag any dependency for Sonatype vetting.
- **No file in livedayfiles.txt** may be edited before the blocked task (Task 13). That includes `src/lib/api/trips.ts`, `src/lib/analytics.ts`, `src/routes/itinerary/index.tsx`, `src/components/trip/TripStopRow.tsx`, `src/ui/icons/index.ts`, `src/lib/lazyChunk.ts` and `size-budget.json`. Importing from them is fine.
  - No new `capture()` event name before Task 13: the `AnalyticsEvent` union is in `src/lib/analytics.ts`.
  - No new icon export before Task 13.
- **Copy:** use the exact strings in the design's behaviour spec (section 2), except where the owner decisions below change them.
- **Verify before release:** one request against the live (old) server confirms that the new capability and intent fields are ignored (Task 11).
- **Owner decisions (2026-12-04), binding:**
  - An applied edit stays in the conversation as the edited-trip card. The app never navigates by itself.
  - "Search instead" keeps the applied edit. The card is marked "Searched instead" and adds "Your trip keeps this change. Undo it if you didn't want it." Undo stays available.
  - Places not found are plain text. The "Add anyway" chip is Task 12, optional and cuttable.
  - "See Pro plans" (link to `/pricing`) is always shown on the edit-limit and re-plan-limit notices, Pro users included.
  - A stream that drops before any answer shows "Try again" with the same request id. It is never re-sent automatically.
  - No client feature flag. The pick card also shows in the dashboard and discover panels. `Aborted` is retried automatically at 2, 4 and 8 seconds, then surfaced. Cards are keyed by the request id the client sent.
- **Solid 2:** read `node_modules/solid-js/skills/solid-2.0/SKILL.md` before writing Solid code.
  - Props are read, never destructured.
  - `createEffect(compute, apply)` takes two functions.
  - Stores are written through the draft.
  - A signal read right after its write returns the old value. Keep a plain variable beside any signal that the same synchronous frame reads back, and call `flush()` before asserting in tests.
- **bigint:** a `TripEditView` and a proto payload carry bigints. Never put one on a `StreamingSession` or into `sessionStorage`/`localStorage`; `JSON.stringify` throws on them.
- **Conflicts** are detected by code with `isTripConflict` (`Code.FailedPrecondition`), never by message text.
- **Test ids:** `trip-edit`, `trip-edit-open`, `trip-edit-undo`, `trip-edit-search`, `trip-pick`, `trip-pick-row`, `trip-notice`, `trip-notice-retry`, `trip-notice-search`, `trip-notice-plans`, `trip-action-plans`, `bound-trip-action`, `trip-turn-panel`, `trip-edit-day-select`.

## Review Focus

The design implies these and gives them no test. Each has a test in the task named.

1. **A drop after an edit, in a continued chat session.** Every follow-up on `/chat` carries `sessionId`, and today's reconnect would resume with a token. A resume skips edit routing and can charge a search. Expected: the same request is re-sent with the same id and no resume token (Task 6).
2. **"Search instead" tapped twice.** Expected: one search is sent and charged, not two (Task 7; the panel in Task 8).
3. **Undo pressed on the card and on the toast.** The second `RestoreTripVersion` would answer FailedPrecondition and turn "Undone" into the stale-trip message. Expected: one call, and the card stays "Undone" (Task 4).
4. **A replay after Undo, or after the toast has gone.** "Try again" and a reconnect replay the edit with the trip as it is now. Expected: no second toast, no highlights again, and an undone card stays undone (Task 4; the box panel in Task 8).
5. **A pick on a trip that was deleted meanwhile.** Expected: the ordinary error shows once, and the pick card's rows are enabled again so another trip can be chosen (Task 7; the panel in Task 8).

## File Structure

| File                                                                                                                                                                                 | Responsibility                                       | Task |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ---- |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`                                                                                                                              | Proto pin                                            | 1    |
| `src/lib/streaming/chatStream.ts`                                                                                                                                                    | Params, the two events, intent, error mapping        | 2    |
| `src/lib/quota-error.ts`                                                                                                                                                             | `EditQuotaReason` and its reader                     | 2    |
| `src/lib/hooks/useChatSession.ts`, `src/lib/streaming-service.ts`                                                                                                                    | New cases; a trip turn saves no completed session    | 2    |
| `src/lib/trips/trip-edit.ts` (new)                                                                                                                                                   | Payload to view, pure                                | 3    |
| `src/lib/trips/edit-highlights.ts` (new)                                                                                                                                             | In-memory highlights per trip                        | 3    |
| `src/lib/trips/apply-trip-edit.ts` (new)                                                                                                                                             | Cache write, toast, Undo state                       | 4    |
| `src/lib/api/trip-actions.ts`                                                                                                                                                        | Re-plan limit message                                | 5    |
| `src/components/chat/TripEditCard.tsx`, `TripPickCard.tsx`, `TripNotice.tsx`, `BoundTripActionCard.tsx` (new)                                                                        | The cards                                            | 5    |
| `src/components/chat/LazyTripCards.tsx` (new)                                                                                                                                        | Lazy wrappers, as `LazyHotelComparisonCard.tsx` does | 5    |
| `src/components/chat/TripActionCard.tsx`                                                                                                                                             | `replace_plan` branch, limit line                    | 5    |
| `src/lib/streaming/reconnect.ts`, `src/lib/streaming/retry-id.ts` (new)                                                                                                              | Re-send, Aborted retry, retry ids                    | 6    |
| `src/lib/chat/trip-turn.ts` (new)                                                                                                                                                    | Notice rule, thread fold, box turn                   | 7, 8 |
| `src/lib/hooks/useChat.ts`, `src/routes/chat/index.tsx`, `src/components/features/Chat/TripChat.tsx`                                                                                 | Chat and trip chat                                   | 7    |
| `src/components/chat/TripTurnPanel.tsx` (new), `src/components/features/Dashboard/DeskHero.tsx`, `src/routes/discover.tsx`                                                           | Box panels                                           | 8    |
| `src/lib/api/assistant.ts`, `src/lib/assistant/turns.ts`, `session.ts`, `src/components/assistant/AssistantCards.tsx`, `AssistantOverlay.tsx`                                        | Ask Loci                                             | 9    |
| `src/lib/api/recents.ts`, `src/lib/recents/types.ts`, `activity-link.ts`, `src/components/features/Recents/ActivityRow.tsx`, `ActivityTypeChips.tsx`, `src/routes/recents/index.tsx` | Recents                                              | 10   |
| Task 13 only: `src/components/trip/TripOverview.tsx`, `TripStopRow.tsx`, `src/lib/analytics.ts`, `size-budget.json`                                                                  | Highlights, events, budget                           | 13   |

---

### Task 1: Proto bump

**Files:**

- Modify: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` (only if the tool changes it)
- Test: `src/lib/streaming/chatStream.proto.test.ts` (new)

**Interfaces:**

- Produces: the proto symbols every later task imports: `ClientCapability.TRIP_EDIT`, `ChatIntent`, `TripEditPayload(Schema)`, `TripCandidate`, `UnresolvedPlace`, `ReplacePlanAction` (chat); `AssistantCapability` and the `tripEdited` event case (assistant); `includeTripEdits` and `Interaction.tripId` (recents).

- [ ] **Step 1: Run `pnpm install`.** Expected: `node_modules/@buf/loci_loci-proto.bufbuild_es/package.json` reads version `2.17.0-20261202090525-59eb00ae0c2b.1`.

- [ ] **Step 2: Write the failing test**

```ts
it("is the v5.60.0 build", () => {
  expect(ClientCapability.TRIP_EDIT).toBe(2);
  expect(ChatIntent.SEARCH).toBe(2);
  expect(StreamEventType.TRIP_EDIT).toBe(18);
  expect(StreamEventType.TRIP_PICK).toBe(19);
  expect(AssistantCapability.TRIP_EDIT).toBe(1);
  expect(
    create(GetInteractionHistoryRequestSchema, { includeTripEdits: true }).includeTripEdits,
  ).toBe(true);
  expect(
    create(TripEditPayloadSchema, { priorVersion: 3n, appliedVersion: 4n }).appliedVersion,
  ).toBe(4n);
});
```

- [ ] **Step 3: Run it.** `pnpm exec vp test run src/lib/streaming/chatStream.proto.test.ts`. Expected: FAIL, `TRIP_EDIT` is undefined.

- [ ] **Step 4: Run `pnpm buf-update`.** Expected: `package.json` pins `2.17.0-20261203184340-f85d9084de29.1`. That build was checked on 2026-12-04: it has the trip-edit symbols and live-day's `locked` and `suggestStopOrder`. If the tool installs a newer build, keep it only if the test passes.
  - Flag for Sonatype vetting: this is a version bump of generated first-party code from the BSR registry, not a new dependency.

- [ ] **Step 5: Run the test, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: all pass. If typecheck now fails inside a live-day file, stop and report; do not edit that file.

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-lock.yaml pnpm-workspace.yaml src/lib/streaming/chatStream.proto.test.ts
git commit -m "chore(proto): take v5.60.0 for trip edits"
```

---

### Task 2: Wire

**Files:**

- Modify: `src/lib/streaming/chatStream.ts` (params :145-168, union :53-143, `mapPayload` :194-331, `buildRequest` :337-358, `terminalError` :496-512)
- Modify: `src/lib/quota-error.ts`, `src/lib/hooks/useChatSession.ts` (`toLegacyEvent`), `src/lib/streaming-service.ts` (`project`, `handleComplete`, `handleStreamComplete`)
- Test: `src/lib/streaming/chatStream.trip-edit.test.ts` (new; model it on `chatStream.hotel.test.ts`), `src/lib/streaming-service.test.ts`
- Modify (mocks only): `src/lib/streaming-service.test.ts` (:30), `src/lib/hooks/useChatRPC.test.ts` (:27), `src/lib/hooks/useStreamedRpc.test.ts` (:17)

**Interfaces:**

- Produces:

```ts
// src/lib/quota-error.ts
export type EditQuotaReason = "edit_daily_limit" | "replan_daily_limit";
export function editQuotaReason(err: unknown): EditQuotaReason | undefined; // from ConnectError.metadata, QUOTA_REASON_HEADER

// src/lib/streaming/chatStream.ts
export type { TripEditPayload, TripCandidate }; // re-exported proto types
export const EDIT_IN_FLIGHT = "edit_in_flight";
/** An event only a search sends: start, token, partial, city_data, itinerary, general_pois, hotels, restaurants, activities, gastronomy, hotel_comparison, route, accessible_route. */
export function isSearchEvent(ev: LociStreamEvent): boolean;
export function terminalError(
  connErr: ConnectError | undefined,
  err: unknown,
  opts?: { tripEdit?: boolean },
): Extract<LociStreamEvent, { kind: "error" }>;
interface ChatStreamParams {
  rendersTripEdit?: boolean;
  intent?: "search" /* plus the existing fields */;
}
type LociStreamEvent =
  | { kind: "trip_edit"; edit: TripEditPayload; message: string }
  | { kind: "trip_pick"; candidates: TripCandidate[]; message: string }
  | /* existing; the error event gains */ { quotaReason?: EditQuotaReason };
```

`isSearchEvent` exists because the plan does not rely on a continued session sending `start`: "this turn is a search" always means "a search event arrived", never "a `start` arrived".

- [ ] **Step 1: Write the failing tests**

```ts
it("lists TRIP_EDIT only for a surface that draws the card", () => {
  expect(buildRequest({ message: "m", rendersTripEdit: true }).capabilities).toEqual([
    ClientCapability.TRIP_EDIT,
  ]);
  expect(
    buildRequest({ message: "m", rendersHotelComparison: true, rendersTripEdit: true })
      .capabilities,
  ).toEqual([ClientCapability.HOTEL_COMPARISON, ClientCapability.TRIP_EDIT]);
});
it("sends intent only for a forced search", () => {
  expect(buildRequest({ message: "m", intent: "search" }).intent).toBe(ChatIntent.SEARCH);
  expect(buildRequest({ message: "m" }).intent).toBe(ChatIntent.UNSPECIFIED);
});
it("maps trip_edit and trip_pick and keeps the event message", () => {
  const edit = create(StreamEventSchema, {
    message: "Added Time Out Market to day 1.",
    payload: { case: "tripEdit", value: { tripId: "t1", priorVersion: 3n, appliedVersion: 4n } },
  });
  expect(mapProtoEvent(edit)).toMatchObject({
    kind: "trip_edit",
    message: "Added Time Out Market to day 1.",
  });
  const pick = create(StreamEventSchema, {
    message: "Which trip do you mean?",
    payload: { case: "tripPick", value: { candidates: [{ tripId: "t1", title: "Lisbon" }] } },
  });
  expect(mapProtoEvent(pick)).toMatchObject({
    kind: "trip_pick",
    message: "Which trip do you mean?",
  });
});
it("carries the edit cap's reason and the server's own words", () => {
  const text = "You've used today's 20 AI edits. Edit the trip by hand, or try again tomorrow.";
  const err = new ConnectError(
    text,
    Code.ResourceExhausted,
    new Headers({ "x-loci-quota-reason": "edit_daily_limit" }),
  );
  expect(terminalError(err, err)).toMatchObject({
    quotaReason: "edit_daily_limit",
    userMessage: text,
    retryable: false,
  });
});
it("names a second send while the first is running, for a capable request only", () => {
  const err = new ConnectError(
    "Still working on your last message. Try again in a moment.",
    Code.Aborted,
  );
  expect(terminalError(err, err, { tripEdit: true })).toMatchObject({
    internalCode: "edit_in_flight",
    retryable: true,
    userMessage: "Still working on your last message. Try again in a moment.",
  });
  expect(terminalError(err, err).internalCode).toBe("Aborted");
});
it("knows a search event from a trip event", () => {
  expect(isSearchEvent({ kind: "start", sessionId: "s1", domain: "itinerary" })).toBe(true);
  expect(isSearchEvent({ kind: "progress", stage: "x" })).toBe(false);
  expect(isSearchEvent({ kind: "complete", sessionId: "" })).toBe(false);
  expect(
    isSearchEvent({ kind: "trip_edit", edit: create(TripEditPayloadSchema, {}), message: "" }),
  ).toBe(false);
  expect(
    isSearchEvent({ kind: "action_proposal", proposal: create(ActionProposalSchema, {}) }),
  ).toBe(false);
});
```

In `src/lib/streaming-service.test.ts`, with the file's `start()`/`feed` harness and `sessionId: "s1"` in the params:

```ts
it("a trip turn in a continued session saves no completed session and unlists the run", async () => {
  feed.push({
    kind: "trip_edit",
    edit: create(TripEditPayloadSchema, { tripId: "t1" }),
    message: "",
    eventId: "e1",
  });
  feed.push({ kind: "complete", sessionId: "", eventId: "e2" });
  await tick();
  await tick();
  expect(manager.onComplete).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem(COMPLETED_SESSION_KEY)).toBeNull();
  expect(loadCompletedSession("s1")).toBeNull();
  expect(liveRuns.s1).toBeUndefined();
});
```

- [ ] **Step 2: Keep the real exports in the three `chatStream` mocks.** In `streaming-service.test.ts`, `useChatRPC.test.ts` and `useStreamedRpc.test.ts` the factory becomes `async (importOriginal) => ({ ...(await importOriginal<typeof import("…/chatStream")>()), streamChatEvents })`. Without it, `isSearchEvent` and `EDIT_IN_FLIGHT` are missing from the mock and those suites throw.

- [ ] **Step 2b: Run the tests.** `pnpm exec vp test run src/lib/streaming/chatStream.trip-edit.test.ts src/lib/streaming-service.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `editQuotaReason` in `src/lib/quota-error.ts`.**

- [ ] **Step 4: Change `chatStream.ts`.**
  - `buildRequest`: capabilities in the order hotel, then trip edit; `intent: params.intent === "search" ? ChatIntent.SEARCH : undefined`.
  - `mapPayload`: cases `tripEdit` and `tripPick`, each taking `message` from `ev.message`.
  - `terminalError`: read `editQuotaReason(connErr)` first and pass the raw message through with `retryable: false`; the signature becomes `terminalError(connErr, err, opts?: { tripEdit?: boolean })`, and only with `opts.tripEdit` is `Code.Aborted` mapped to `internalCode: EDIT_IN_FLIGHT`, `retryable: true`, the raw message, and the fallback "Still working on your last message. Try again in a moment." when it is empty. `streamChatEvents` passes `{ tripEdit: params.rendersTripEdit }`. A request without the capability keeps today's mapping.
  - `streamChatEvents`: the error built by hand after the one-shot refresh and reopen (:438-443) goes through `terminalError` too, so it keeps `quotaReason` and `EDIT_IN_FLIGHT`.
  - Add `isSearchEvent`.

- [ ] **Step 5: Add the two cases to `toLegacyEvent`** (`useChatSession.ts`): both return `{ Type: "progress", Data: ev.message }`. That hook never sets the capability; the cases keep the switch exhaustive.

- [ ] **Step 6: Change `streaming-service.ts`.**
  - `Run` gains `tripTurn: boolean`. `project` sets it on `trip_edit` and `trip_pick`, and on an `action_proposal` that arrives before any `isSearchEvent` on that run.
  - `project` gets `case "trip_edit"` and `case "trip_pick"`: `mgr.onProgress(mgr.session)` only. The payload reaches the caller through `onEvent`.
  - `handleComplete` and `handleStreamComplete` end a `tripTurn` run through the existing `abandon(run)` in place of `finalize(run)`: no completed-session write, the run is unlisted, `onComplete` still fires.

- [ ] **Step 7: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: all pass; `chatStream.hotel.test.ts` still asserts `[]` with no flag.

- [ ] **Step 8: Commit**

```bash
git add src/lib/streaming src/lib/quota-error.ts src/lib/hooks/useChatSession.ts src/lib/streaming-service.ts src/lib/streaming-service.test.ts
git commit -m "feat(stream): map trip_edit, trip_pick and the edit errors"
```

---

### Task 3: Model and highlights store

**Files:**

- Create: `src/lib/trips/trip-edit.ts`, `src/lib/trips/edit-highlights.ts`
- Test: `src/lib/trips/trip-edit.test.ts`, `src/lib/trips/edit-highlights.test.ts`

**Interfaces:**

- Consumes: `TripEditPayload` (Task 2); `mapTrip`, `Trip` from `~/lib/api/trips`.
- Produces:

```ts
// trip-edit.ts (pure)
export type TripEditState = "applied" | "unchanged" | "not_found" | "failed";
export interface EditedStop {
  id: string;
  name: string;
  dayNumber: number;
}
export interface UnresolvedLine {
  query: string;
  cityName: string;
  dayNumber: number;
} // not the proto's UnresolvedPlace
export interface TripEditView {
  key: string;
  tripId: string;
  tripTitle?: string;
  state: TripEditState;
  summary: string;
  added: EditedStop[];
  changed: EditedStop[];
  unresolved: UnresolvedLine[];
  awaitsOwner: boolean;
  priorVersion: bigint;
  appliedVersion: bigint;
  canUndo: boolean;
  trip?: Trip;
}
export const EDIT_FAILED_MESSAGE = "I couldn't work that change out. Nothing was changed.";
export function toTripEditView(edit: TripEditPayload, message: string, key: string): TripEditView;
export function unresolvedLine(u: UnresolvedLine): string; // `"Query" in City, day 2`
export function stopLine(s: EditedStop): string; // `Name · Day 2`

// edit-highlights.ts
export const HIGHLIGHT_TTL_MS = 600_000;
export interface EditHighlights {
  added: Set<string>;
  changed: Set<string>;
  version: bigint;
}
export function setEditHighlights(
  tripId: string,
  h: { added: string[]; changed: string[]; version: bigint },
): void;
export function editHighlights(tripId: string): EditHighlights | undefined; // reactive read
export function clearEditHighlights(tripId: string): void;
```

- State order, from the design: `failed` (versions equal, no summary, nothing unresolved), `not_found` (versions equal, something unresolved), `unchanged` (versions equal, summary only), `applied` (versions differ).
- `summary` is the payload's summary, or `message` when that is empty, or `EDIT_FAILED_MESSAGE` for `failed` with neither.
- `canUndo` is `state === "applied" && !awaitsOwner`.
- Stop names and day numbers come from `edit.trip`; an id the trip does not hold is left out.

- [ ] **Step 1: Write the failing tests**

```ts
const lisbon = {
  id: "t1",
  title: "Lisbon · 3 days",
  version: 4n,
  days: [
    { id: "d1", dayNumber: 1, stops: [{ id: "s1", name: "Time Out Market" }] },
    { id: "d2", dayNumber: 2, stops: [{ id: "s2", name: "LX Factory" }] },
  ],
};
const payload = (v: Partial<MessageInitShape<typeof TripEditPayloadSchema>>) =>
  create(TripEditPayloadSchema, { tripId: "t1", ...v });

it("failed: versions equal, no summary, nothing unresolved", () => {
  const v = toTripEditView(payload({}), "", "r1");
  expect(v).toMatchObject({
    state: "failed",
    canUndo: false,
    key: "r1",
    summary: EDIT_FAILED_MESSAGE,
  });
});
it("not_found: versions equal with places not found", () => {
  const v = toTripEditView(
    payload({
      priorVersion: 3n,
      appliedVersion: 3n,
      unresolved: [{ query: "Pasteis de Belem", cityName: "Lisbon", dayNumber: 2 }],
    }),
    "",
    "r1",
  );
  expect(v.state).toBe("not_found");
  expect(unresolvedLine(v.unresolved[0])).toBe('"Pasteis de Belem" in Lisbon, day 2');
  expect(unresolvedLine({ query: "X", cityName: "", dayNumber: 0 })).toBe('"X"');
});
it("unchanged: versions equal with a summary only", () => {
  expect(
    toTripEditView(
      payload({
        priorVersion: 3n,
        appliedVersion: 3n,
        summary: "Time Out Market is already on the trip.",
      }),
      "",
      "r1",
    ).state,
  ).toBe("unchanged");
});
it("applied: names and days come from the trip", () => {
  const v = toTripEditView(
    payload({
      trip: lisbon,
      priorVersion: 3n,
      appliedVersion: 4n,
      addedStopIds: ["s1", "gone"],
      changedStopIds: ["s2"],
      summary: "Added Time Out Market to day 1.",
    }),
    "",
    "r1",
  );
  expect(v).toMatchObject({ state: "applied", canUndo: true, tripTitle: "Lisbon · 3 days" });
  expect(v.added).toEqual([{ id: "s1", name: "Time Out Market", dayNumber: 1 }]);
  expect(stopLine(v.changed[0])).toBe("LX Factory · Day 2");
});
it("a co-planner's edit is never undoable and has no trip", () => {
  const v = toTripEditView(
    payload({ awaitsOwner: true, priorVersion: 3n, appliedVersion: 4n, summary: "Sent." }),
    "",
    "r1",
  );
  expect(v).toMatchObject({ canUndo: false, trip: undefined, summary: "Sent." });
});
it("applied with no trip still has the summary", () => {
  expect(
    toTripEditView(
      payload({ priorVersion: 3n, appliedVersion: 4n, summary: "Added one stop." }),
      "",
      "r1",
    ),
  ).toMatchObject({ state: "applied", summary: "Added one stop.", added: [] });
});
```

Highlights (fake timers). Store writes land on the next flush, so every write is followed by `flush()` from `solid-js` before the assert, as `toast-store.test.ts` does:

```ts
setEditHighlights("t1", { added: ["s1"], changed: ["s2"], version: 4n });
flush();
expect(editHighlights("t1")?.added.has("s1")).toBe(true);
expect(editHighlights("t2")).toBeUndefined();
vi.advanceTimersByTime(HIGHLIGHT_TTL_MS);
flush();
expect(editHighlights("t1")).toBeUndefined();
setEditHighlights("t1", { added: ["s1"], changed: [], version: 4n });
flush();
expect(editHighlights("t1")?.added.has("s1")).toBe(true);
clearEditHighlights("t1");
flush();
expect(editHighlights("t1")).toBeUndefined();
```

- [ ] **Step 2: Run them.** Expected: FAIL, modules not found.
- [ ] **Step 3: Implement `trip-edit.ts`.**
- [ ] **Step 4: Implement `edit-highlights.ts`** as a module-level `createStore` (the pattern in `src/lib/toast-store.ts`), with one timer per trip.
- [ ] **Step 5: Run the tests, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 6: Commit** `feat(trips): trip edit view model and highlights store`.

---

### Task 4: Apply and Undo

**Files:**

- Create: `src/lib/trips/apply-trip-edit.ts`
- Test: `src/lib/trips/apply-trip-edit.test.ts` (set up as `delete-with-undo.test.ts` does)

**Interfaces:**

- Consumes: `TripEditView`, `setEditHighlights`, `clearEditHighlights` (Task 3); `rememberTrip`, `tripKeys`, `tripTracking.restoreVersion`, `isTripConflict` from `~/lib/api/trips`; `showToast` from `~/lib/toast-store`.
- Produces:

```ts
export type UndoStatus = "idle" | "undoing" | "undone" | "stale" | "failed";
export interface UndoDeps {
  restoreVersion: (i: { tripId: string; version: bigint; baseVersion: bigint }) => Promise<Trip>;
}
export interface ApplyHooks {
  onTrip?: (trip: Trip) => void;
} // the trip as written to the cache, on apply and on undo
export const TRIP_EDIT_UNDO_TTL_MS = 8000;
export function applyTripEdit(qc: QueryClient, view: TripEditView, hooks?: ApplyHooks): void;
export function undoTripEdit(qc: QueryClient, view: TripEditView, deps?: UndoDeps): Promise<void>;
export function undoStatus(view: TripEditView): UndoStatus; // reactive, keyed by view.key
```

- State is a module-level plain `Map` keyed by `view.key`, holding the status and the hooks given at apply time. The `Map` is the source of truth for "applied once" and for Undo's guard, because a store read in the same frame as its write returns the old value. Each status change is mirrored into a `createStore` that only `undoStatus` reads.
- **Apply, first time for a key, applied view only:**
  - `rememberTrip(qc, view.trip)` when the view has a trip; otherwise invalidate `tripKeys.detail` and `tripKeys.list()`.
  - Invalidate `tripKeys.versions(tripId)`.
  - Set the highlights with `version: view.appliedVersion`.
  - Call `hooks.onTrip` with the trip `rememberTrip` kept.
  - Show a toast with id `trip-edit-${key}`, title "Trip updated", action "Undo", `ttlMs` 8000. No toast when `canUndo` is false.
- **Apply, again for a known key (a replay):** `rememberTrip` only. No toast, no highlights, status untouched.
- **A view that is not applied:** nothing.
- **Undo:**
  - Returns at once when the `Map`'s status is `undoing` or `undone`.
  - Calls `restoreVersion({ tripId, version: priorVersion, baseVersion: appliedVersion })`.
  - Success: `rememberTrip`, invalidate versions, clear highlights, status `undone`, toast "Change undone" under the same id, and last `onTrip(restored)`.
  - `isTripConflict`: status `stale`, invalidate detail and versions, toast "This trip has changed since. Use History on the trip to go back."
  - Any other error: status `failed`, the toast is dismissed.
- **`onTrip` is never trusted:** every call is wrapped in `try/catch` and logged with `logger.warn`. The page that gave the hook may be gone by the time the toast's Undo runs.

- [ ] **Step 1: Write the failing tests** (`applied` is an applied view with `trip.version === 4n`, key `"r1"`; `deps.restoreVersion` is a `vi.fn` that resolves the trip at version `5n`). Call `flush()` after every synchronous write (`applyTripEdit`, `dismissToast`) and after every awaited `undoTripEdit`, before asserting on `toasts`, `editHighlights` or `undoStatus`; the blocks below show it where an assert follows a synchronous write.

```ts
it("apply writes the trip, marks versions stale, sets highlights and offers Undo", () => {
  applyTripEdit(qc, applied, { onTrip });
  flush();
  expect(qc.getQueryData<Trip>(tripKeys.detail("t1"))!.version >= 4n).toBe(true);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: tripKeys.versions("t1") });
  expect(editHighlights("t1")?.added.has("s1")).toBe(true);
  expect(toasts.find((t) => t.id === "trip-edit-r1")).toMatchObject({
    title: "Trip updated",
    ttlMs: 8000,
    action: { label: "Undo" },
  });
  expect(onTrip).toHaveBeenCalledTimes(1);
});
it("a view that changed nothing does none of that", () => {
  applyTripEdit(qc, { ...applied, state: "unchanged", canUndo: false });
  flush();
  expect(toasts).toHaveLength(0);
  expect(editHighlights("t1")).toBeUndefined();
});
it("undo restores the prior version against the applied one", async () => {
  applyTripEdit(qc, applied, { onTrip });
  await undoTripEdit(qc, applied, deps);
  expect(deps.restoreVersion).toHaveBeenCalledWith({ tripId: "t1", version: 3n, baseVersion: 4n });
  expect(undoStatus(applied)).toBe("undone");
  expect(editHighlights("t1")).toBeUndefined();
  expect(onTrip).toHaveBeenLastCalledWith(expect.objectContaining({ version: 5n }));
  expect(toasts.find((t) => t.id === "trip-edit-r1")?.title).toBe("Change undone");
});
it("a trip that moved on is stale; any other error can be tried again", async () => {
  deps.restoreVersion.mockRejectedValueOnce(new ConnectError("conflict", Code.FailedPrecondition));
  applyTripEdit(qc, applied);
  await undoTripEdit(qc, applied, deps);
  expect(undoStatus(applied)).toBe("stale");
  // a second view, key "r2":
  deps.restoreVersion.mockRejectedValueOnce(new Error("offline"));
  applyTripEdit(qc, other);
  await undoTripEdit(qc, other, deps);
  expect(undoStatus(other)).toBe("failed");
});
it("the toast's Undo flips the card's status", async () => {
  applyTripEdit(qc, applied);
  await toasts.find((t) => t.id === "trip-edit-r1")!.action!.run!();
  expect(undoStatus(applied)).toBe("undone");
});
it("a hook that throws does not turn a good Undo into a failed one", async () => {
  applyTripEdit(qc, applied, {
    onTrip: () => {
      throw new Error("page is gone");
    },
  });
  await undoTripEdit(qc, applied, deps);
  expect(undoStatus(applied)).toBe("undone");
});
// Review Focus 3
it("Undo from the card and from the toast restores once", async () => {
  applyTripEdit(qc, applied);
  await Promise.all([undoTripEdit(qc, applied, deps), undoTripEdit(qc, applied, deps)]);
  await undoTripEdit(qc, applied, deps);
  flush();
  expect(deps.restoreVersion).toHaveBeenCalledTimes(1);
  expect(undoStatus(applied)).toBe("undone");
});
// Review Focus 4
it("a replay after Undo raises no toast, sets no highlights and stays undone", async () => {
  applyTripEdit(qc, applied);
  await undoTripEdit(qc, applied, deps);
  dismissToast("trip-edit-r1");
  flush();
  applyTripEdit(qc, applied);
  flush();
  expect(toasts).toHaveLength(0);
  expect(editHighlights("t1")).toBeUndefined();
  expect(undoStatus(applied)).toBe("undone");
});
```

The toast test needs the default `deps`: mock `tripTracking.restoreVersion` for that test.

- [ ] **Step 2: Run them.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement `apply-trip-edit.ts`.**
- [ ] **Step 4: Run the tests, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 5: Commit** `feat(trips): apply a trip edit and undo it`.

---

### Task 5: Cards

**Files:**

- Create: `src/components/chat/TripEditCard.tsx`, `TripPickCard.tsx`, `TripNotice.tsx`, `BoundTripActionCard.tsx`, `LazyTripCards.tsx`
- Modify: `src/components/chat/TripActionCard.tsx`, `src/lib/api/trip-actions.ts`
- Test: `src/components/chat/TripEditCard.test.tsx`, `TripPickCard.test.tsx`, `TripNotice.test.tsx`, `BoundTripActionCard.test.tsx` (new); `TripActionCard.test.ts`

**Interfaces:**

- Consumes: `TripEditView`, `stopLine`, `unresolvedLine` (Task 3); `undoTripEdit`, `undoStatus` (Task 4); `editQuotaReason` (Task 2); `useTrip` from `~/lib/api/trips`; `queryClient` from `~/lib/query-client`.
- Produces:

```ts
export interface TripNoticeData { kind: "edit_limit" | "in_flight" | "dropped"; message: string }   // exported from TripNotice.tsx
TripEditCard(props: { view: TripEditView; searchedInstead?: boolean; onSearchInstead?: () => void;
  onNavigate?: () => void; undo?: (view: TripEditView) => Promise<void> /* tests */ });
TripPickCard(props: { title: string; candidates: TripCandidate[]; pickedTripId?: string; onPick: (tripId: string) => void });
TripNotice(props: { notice: TripNoticeData; searchedInstead?: boolean; onSearchInstead?: () => void; onRetry?: () => void });
BoundTripActionCard(props: { proposal: ActionProposal; onApplied: TripActionCardProps["onApplied"]; onDismissed: () => void;
  api?: TripActionApi /* tests; passed through to TripActionCard */ });
// LazyTripCards.tsx: the same four under the same names, each `lazy()` inside its own <Loading>
// src/lib/api/trip-actions.ts
export const REPLAN_LIMIT_FALLBACK = "You've used today's AI re-plans. Try again tomorrow.";
export const isReplanLimit = (err: unknown): boolean;   // editQuotaReason(err) === "replan_daily_limit"
```

Copy and buttons come from design section 2. Decisions the design leaves open:

- **TripEditCard**
  - The title by state: "Trip updated", "Nothing to change", "Couldn't find those places"; `failed` shows the summary alone.
  - Buttons in the design's order. "Open trip" is a plain `<a href={`/trips/${tripId}?view=overview`}>`, not the router's `<A>` (which throws outside a `<Router>`, as in the overlay and in tests). Its `onClick` runs `props.onNavigate?.()` inside `onFlush`, the `leaveForTrip` pattern in `HotelComparisonCard.tsx` (:209-213). The app's router intercepts same-origin anchors.
  - Undo is drawn only when `view.canUndo`, and reads `undoStatus(props.view)` in JSX.
  - "Search instead" is drawn only when `onSearchInstead` is given. With `searchedInstead` it is replaced by the text "Searched instead"; an applied card adds "Your trip keeps this change. Undo it if you didn't want it." only while Undo is possible: `view.canUndo` and a status that is neither `undone` nor `stale`.
  - The co-planner line shows when `view.awaitsOwner`.
- **TripPickCard**
  - The row's second line is `${cityName} · ${dayCount} days · Saved` when `savedAt` is set, else `· Draft`; "1 day" in the singular.
  - Once `pickedTripId` is set the rows are disabled and the card reads "You picked <title>." The card also keeps its own plain `picked` guard so a double click calls `onPick` once.
- **TripNotice**
  - `edit_limit`: "Search instead" and a "See Pro plans" link to `/pricing`, always.
  - `in_flight` and `dropped`: "Try again".
- **TripActionCard, `replacePlan`**
  - Body: `proposal.summary`, or `Replace your plan with this: ${dayCount} days, ${stopCount} stops.`
  - Note: "You can get your current plan back from History."
  - Buttons: "Replace plan" (the confirm button) and "Keep my plan" (the dismiss button).
- **TripActionCard, re-plan limit:** `tripActionErrorMessage` checks the limit first, before its existing switch: `if (isReplanLimit(err)) return (err as ConnectError).rawMessage || REPLAN_LIMIT_FALLBACK;`. Every other branch is unchanged. Only when `isReplanLimit` does the card show a "See Pro plans" link (`trip-action-plans`); Confirm stays enabled.
- **`TripNoticeData` is a type in a component file:** every `lib/` module takes it with `import type`, so `TripNotice.tsx` stays out of the static chunk.
- **BoundTripActionCard:** wraps `TripActionCard` with `baseVersion` and `suggestion` from `useTrip(() => props.proposal.tripId)`. `onConflict` invalidates that trip's detail key.

- [ ] **Step 1: Check that a replaced plan can be restored.** Read `ReplaceDays` in `/Volumes/PortableSSD/Work/production/apps/Loci/loci-connect-server` and confirm it writes a trip version. If it does not, leave the History note out and report it.

- [ ] **Step 2: Write the failing tests** (each mounts with `render` from `@solidjs/web`; `text()` is the card's `textContent`)

```ts
// TripEditCard.test.tsx
it("applied: title, trip title, lists, three buttons", () => {
  mount({ view: applied, onSearchInstead });
  expect(text()).toContain("Trip updated");
  expect(text()).toContain("Lisbon · 3 days");
  expect(text()).toContain("Time Out Market · Day 1");
  expect(q("trip-edit-open")!.getAttribute("href")).toBe("/trips/t1?view=overview");
  expect(q("trip-edit-undo")).not.toBeNull();
  expect(q("trip-edit-search")).not.toBeNull();
});
it("applied with places not found says they were not added", () => {
  expect(text()).toContain(
    "These weren't added. Check the spelling, or add them on the trip page.",
  );
});
it("not found: its title, the list, and no Undo", () => {
  mount({ view: notFound, onSearchInstead });
  expect(text()).toContain("Couldn't find those places");
  expect(text()).toContain('"Pasteis de Belem" in Lisbon, day 2');
  expect(text()).toContain("Nothing was changed.");
  expect(q("trip-edit-undo")).toBeNull();
  expect(q("trip-edit-open")).not.toBeNull();
});
it("nothing to change: its title and the summary", () => {
  mount({ view: unchanged, onSearchInstead });
  expect(text()).toContain("Nothing to change");
  expect(text()).toContain("Time Out Market is already on the trip.");
  expect(q("trip-edit-undo")).toBeNull();
});
it("failed: the message and Search instead only", () => {
  mount({ view: failed, onSearchInstead });
  expect(text()).toContain("I couldn't work that change out. Nothing was changed.");
  expect(q("trip-edit-search")).not.toBeNull();
  expect(q("trip-edit-open")).toBeNull();
  expect(q("trip-edit-undo")).toBeNull();
});
it("a co-planner sees the suggestion line and no Undo", () => {
  mount({ view: { ...applied, awaitsOwner: true, canUndo: false } });
  expect(text()).toContain(
    "You're a co-planner on this trip, so your changes go to the owner as suggestions.",
  );
  expect(q("trip-edit-undo")).toBeNull();
});
// The next four mock ~/lib/trips/apply-trip-edit; `status` is a signal the mocked undoStatus reads.
it("Undo: Undoing…, then Undone with Open trip only", async () => {
  mount({ view: applied, onSearchInstead });
  setStatus("undoing");
  flush();
  expect(text()).toContain("Undoing…");
  setStatus("undone");
  flush();
  expect(text()).toContain("Undone. Your trip is back to how it was.");
  expect(q("trip-edit-undo")).toBeNull();
  expect(q("trip-edit-search")).toBeNull();
  expect(q("trip-edit-open")).not.toBeNull();
});
it("a stale Undo points at History", () => {
  setStatus("stale");
  flush();
  expect(text()).toContain(
    "This trip has changed since, so Undo can't put it back. Open History on the trip to restore an earlier version.",
  );
  expect(q("trip-edit-undo")).toBeNull();
});
it("a failed Undo can be tried again", () => {
  setStatus("failed");
  flush();
  expect(text()).toContain("Couldn't undo. Try again.");
  expect(q("trip-edit-undo")).not.toBeNull();
});
it("the Undo button calls undo with the view", () => {
  mount({ view: applied, undo });
  q("trip-edit-undo")!.click();
  expect(undo).toHaveBeenCalledWith(applied);
});
it("searched instead replaces the button and says the trip keeps the change", () => {
  mount({ view: applied, searchedInstead: true, onSearchInstead });
  expect(q("trip-edit-search")).toBeNull();
  expect(text()).toContain("Searched instead");
  expect(text()).toContain("Your trip keeps this change. Undo it if you didn't want it.");
  expect(q("trip-edit-undo")).not.toBeNull();
});
it("does not tell a co-planner, or a stale card, to Undo", () => {
  mount({
    view: { ...applied, awaitsOwner: true, canUndo: false },
    searchedInstead: true,
    onSearchInstead,
  });
  expect(text()).not.toContain("Your trip keeps this change.");
  mount({ view: applied, searchedInstead: true, onSearchInstead });
  setStatus("stale");
  flush();
  expect(text()).not.toContain("Your trip keeps this change.");
});
it("Open trip tells the host it is leaving", () => {
  mount({ view: applied, onNavigate });
  q("trip-edit-open")!.click();
  flush();
  expect(onNavigate).toHaveBeenCalledTimes(1);
});
it("no Search instead without a handler (Ask Loci)", () => {
  mount({ view: applied });
  expect(q("trip-edit-search")).toBeNull();
});

// TripPickCard.test.tsx
it("rows read city, days and Saved or Draft", () => {
  expect(text()).toContain("Lisbon · 3 days · Saved");
  expect(text()).toContain("Porto · 1 day · Draft");
});
it("a pick is sent once and disables the rows", () => {
  rows()[0].click();
  rows()[0].click();
  expect(onPick).toHaveBeenCalledTimes(1);
  expect(onPick).toHaveBeenCalledWith("t1");
});
it("shows what was picked", () => {
  mount({ pickedTripId: "t1" });
  expect(text()).toContain("You picked Lisbon.");
  expect(rows().every((r) => r.disabled)).toBe(true);
});
it("falls back to the title when the server sent none", () => {
  mount({ title: "" });
  expect(text()).toContain("Which trip do you mean?");
});

// TripNotice.test.tsx
it("the edit limit always offers Pro plans", () => {
  mount({ notice: { kind: "edit_limit", message: "" }, onSearchInstead });
  expect(text()).toContain(
    "You've used today's AI edits. You can still edit the trip by hand, or try again tomorrow.",
  );
  expect(q("trip-notice-plans")!.getAttribute("href")).toBe("/pricing");
  expect(q("trip-notice-search")).not.toBeNull();
});
it("in flight and dropped offer Try again", () => {
  mount({ notice: { kind: "dropped", message: "" }, onRetry });
  expect(text()).toContain("The connection dropped before Loci answered. Try again.");
  q("trip-notice-retry")!.click();
  expect(onRetry).toHaveBeenCalledTimes(1);
});

// TripActionCard.test.ts
it("replace_plan: its own buttons and the count fallback", () => {
  // proposal: summary "", action replacePlan { dayCount: 3, stopCount: 12 }
  expect(text()).toContain("Replace your plan with this: 3 days, 12 stops.");
  expect(q("trip-action-confirm")!.textContent).toBe("Replace plan");
  expect(q("trip-action-dismiss")!.textContent).toBe("Keep my plan");
});
it("any other error keeps its own words and shows no Pro plans link", async () => {
  // api.apply rejects new ConnectError("gone", Code.NotFound)
  expect(q("trip-action-error")!.textContent).toBe("This suggestion is no longer available.");
  expect(q("trip-action-plans")).toBeNull();
});
it("the re-plan limit stays on the card with Pro plans and Confirm enabled", async () => {
  // api.apply rejects ResourceExhausted with header replan_daily_limit and the server's message
  expect(q("trip-action-error")!.textContent).toContain(
    "You've used today's 3 AI re-plans. Try again tomorrow.",
  );
  expect(q("trip-action-plans")!.getAttribute("href")).toBe("/pricing");
  expect((q("trip-action-confirm") as HTMLButtonElement).disabled).toBe(false);
});

// BoundTripActionCard.test.tsx
it("is disabled until its trip has loaded, then applies against that version", async () => {
  expect((q("trip-action-confirm") as HTMLButtonElement).disabled).toBe(true);
  // mounted with the `api` prop; after the trip query resolves with version 7n and Confirm is clicked:
  expect(api.apply).toHaveBeenCalledWith("p1", undefined, 7n);
});
```

- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement `isReplanLimit` and the limit branch of `tripActionErrorMessage`.**
- [ ] **Step 5: Add the `replacePlan` branch and the limit line to `TripActionCard.tsx`.**
- [ ] **Step 6: Implement `TripEditCard.tsx`.**
- [ ] **Step 7: Implement `TripPickCard.tsx`.**
- [ ] **Step 8: Implement `TripNotice.tsx`.**
- [ ] **Step 9: Implement `BoundTripActionCard.tsx`.**
- [ ] **Step 10: Implement `LazyTripCards.tsx`.**
- [ ] **Step 11: Run the tests, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 11b: Run `pnpm exec vp build && pnpm size`.** Expected: `/chat` within budget; `TripActionCard.tsx` is in its static graph. If it is over, stop and report.
- [ ] **Step 12: Commit** `feat(chat): trip edit, pick and notice cards; replace_plan`.

---

### Task 6: Reconnect and retry ids

**Files:**

- Modify: `src/lib/streaming/reconnect.ts`, `src/lib/streaming-service.ts` (`consume`)
- Create: `src/lib/streaming/retry-id.ts`
- Test: `src/lib/streaming/reconnect.test.ts`, `src/lib/streaming/retry-id.test.ts` (new); `src/lib/streaming-service.test.ts`

**Interfaces:**

- Consumes: `EDIT_IN_FLIGHT`, `rendersTripEdit` (Task 2).
- Produces:

```ts
// reconnect.ts
reconnectPolicyDefaults.editRetryMs = [2000, 4000, 8000];  // and on reconnectPolicy
export function streamWithEditRecovery(params: ChatStreamParams, signal?: AbortSignal): AsyncGenerator<LociStreamEvent>;
// retry-id.ts
export const RETRY_ID_TTL_MS = 300_000;
export function createRetryIds(ttlMs?: number): { idFor(key: string): string; failed(key: string): void; settled(key: string): void };
export const retryKey = (text: string, tripId?: string): string;   // `${tripId ?? ""}\n${text.trim()}`
```

- **`streamWithEditRecovery`** wraps `streamChatEvents`. Everything it does not handle passes through untouched.
  - An `error` with `internalCode === EDIT_IN_FLIGHT` on a request with `rendersTripEdit`: wait `editRetryMs[n]`, open the same params again; after the third wait, yield the error.
  - A transport error after a `trip_edit`, `trip_pick` or `action_proposal` when no `isSearchEvent` has arrived on this request: wait `backoffMs[n]`, open `{ ...params, resumeToken: undefined }` again; out of tries, yield the error. Replayed events are yielded again; consumers fold them by request id.
- **`streamWithReconnect`** iterates `streamWithEditRecovery` where it iterated `streamChatEvents`, and gains one rule. A transport failure on a request with `rendersTripEdit` and no `resumeToken`, while no `isSearchEvent` of that request has been yielded, is yielded as it is: never resumed, never polled with `GetRunStatus`. That covers a drop before any event and the error `streamWithEditRecovery` gives up with after its re-sends, which would otherwise be resumed with a `trip_edit` event id as the token. A request without the capability behaves exactly as today.
- **One `createRetryIds()` per surface** (each `useChat`, DeskHero, discover), never a shared one, and every key is built with `retryKey`. A failed "add a cafe" on one trip must not hand its id to the same words about another trip: the server would replay the first trip's edit.
- **`idFor(key)`** returns a new id (`newRequestId()`), unless `failed(key)` was called for the id it last gave and neither `settled(key)` nor `ttlMs` has passed since; then it returns that id again.
- **`consume`'s `finally`** deletes the run only when `this.runs.get(run.requestId) === run`, so a retry that reuses an id is not unlisted by the old reader. This replaces the design's "waits for the old run to be removed" (design 6.7): the intent is the same, and in every caller the old run has already ended. Record the deviation in the pull request.

- [ ] **Step 1: Write the failing tests** (`reconnect.test.ts` mocks `./chatStream`'s `streamChatEvents` with scripted generators, records each call's params in `calls`, mocks `../api/llm`'s `getRunStatuses`, and sets `backoffMs` and `editRetryMs` to zeros)

```ts
it("pins the Aborted retry at 2, 4 and 8 seconds", () => {
  expect(reconnectPolicyDefaults.editRetryMs).toEqual([2000, 4000, 8000]);
});
// Review Focus 1
it("re-sends, never resumes, after a drop that follows a trip_edit in a continued session", async () => {
  script([tripEdit("e1"), transportError()], [tripEdit("e9"), complete("e10")]);
  const out = await collect(
    streamWithReconnect({
      message: "add a cafe",
      requestId: "r1",
      sessionId: "s1",
      rendersTripEdit: true,
    }),
  );
  expect(calls).toHaveLength(2);
  expect(calls[1]).toMatchObject({ requestId: "r1", sessionId: "s1" });
  expect(calls[1].resumeToken).toBeUndefined();
  expect(getRunStatuses).not.toHaveBeenCalled();
  expect(out.map((e) => e.kind)).toEqual(["trip_edit", "trip_edit", "complete"]);
});
it("still resumes a search that has started", async () => {
  script([start("s1", "e1"), itinerary("e2"), transportError()], [complete("e3")]);
  await collect(
    streamWithReconnect({ message: "3 days in Lisbon", requestId: "r1", rendersTripEdit: true }),
  );
  expect(calls[1]).toMatchObject({ sessionId: "s1", resumeToken: "e2" });
});
it("retries Aborted three times, then surfaces it", async () => {
  script([inFlight()], [inFlight()], [inFlight()], [inFlight()]);
  const out = await collect(
    streamWithReconnect({ message: "m", requestId: "r1", rendersTripEdit: true }),
  );
  expect(calls).toHaveLength(4);
  expect(calls.every((c) => c.requestId === "r1")).toBe(true);
  expect(out.at(-1)).toMatchObject({ kind: "error", internalCode: "edit_in_flight" });
});
it("passes a drop before any event through and sends nothing again, also in a continued session", async () => {
  script([transportError()]);
  const out = await collect(
    streamWithReconnect({ message: "m", requestId: "r1", sessionId: "s1", rendersTripEdit: true }),
  );
  expect(calls).toHaveLength(1);
  expect(getRunStatuses).not.toHaveBeenCalled();
  expect(out).toEqual([expect.objectContaining({ kind: "error", transport: true })]);
});

// Review Focus 1
it("never resumes or polls once the re-sends of an edit turn are used up", async () => {
  script(
    [tripEdit("e1"), transportError()],
    [tripEdit("e2"), transportError()],
    [tripEdit("e3"), transportError()],
    [tripEdit("e4"), transportError()],
  );
  const out = await collect(
    streamWithReconnect({
      message: "add a cafe",
      requestId: "r1",
      sessionId: "s1",
      rendersTripEdit: true,
    }),
  );
  expect(calls).toHaveLength(4);
  expect(calls.every((c) => c.resumeToken === undefined)).toBe(true);
  expect(getRunStatuses).not.toHaveBeenCalled();
  expect(out.at(-1)).toMatchObject({ kind: "error", transport: true });
});
it("does not retry Aborted for a request without the capability", async () => {
  script([aborted()]); // the error as terminalError maps it with no capability: internalCode "Aborted"
  await collect(streamWithReconnect({ message: "m", requestId: "r1" }));
  expect(calls).toHaveLength(1);
});

// retry-id.test.ts (fake timers)
const ids = createRetryIds(1000);
const a = ids.idFor("add a cafe");
expect(ids.idFor("add a cafe")).not.toBe(a); // never failed: a new message gets a new id
const b = ids.idFor("add a cafe");
ids.failed("add a cafe");
expect(ids.idFor("add a cafe")).toBe(b); // Try again reuses it
ids.settled("add a cafe");
expect(ids.idFor("add a cafe")).not.toBe(b);
const c = ids.idFor("x");
ids.failed("x");
vi.advanceTimersByTime(1001);
expect(ids.idFor("x")).not.toBe(c);
const d = ids.idFor(retryKey("add a cafe", "t1"));
ids.failed(retryKey("add a cafe", "t1"));
expect(ids.idFor(retryKey("add a cafe", "t2"))).not.toBe(d); // the same words about another trip
expect(ids.idFor(retryKey(" add a cafe ", "t1"))).toBe(d);

// streaming-service.test.ts
it("a retry that reuses a request id is still stoppable after the first reader returns", async () => {
  // start run A with requestId "r1" and end it on an error; start run B with "r1" in the same tick
  await tick();
  await tick();
  streamingService.stop("r1");
  expect(signals[1].aborted).toBe(true);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `streamWithEditRecovery` in `reconnect.ts`.**
- [ ] **Step 4: Add the pass-through rule to `streamWithReconnect`** and the two new lines to the file header's policy table.
- [ ] **Step 5: Implement `retry-id.ts`.**
- [ ] **Step 6: Make `consume`'s `finally` identity-checked in `streaming-service.ts`.**
- [ ] **Step 7: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: pass; the existing "streamingService → reconnect" tests are unchanged.
- [ ] **Step 8: Commit** `feat(stream): re-send a handled turn, retry Aborted, reuse request ids`.

---

### Task 7: Chat and trip chat

**Files:**

- Create: `src/lib/chat/trip-turn.ts` (the thread half; Task 8 adds the box half)
- Modify: `src/lib/hooks/useChat.ts`, `src/routes/chat/index.tsx` (:261-336), `src/components/features/Chat/TripChat.tsx`
- Test: `src/lib/chat/trip-turn.test.ts`, `src/lib/hooks/useChat.trip-edit.test.ts`, `src/components/features/Chat/TripChat.trip-edit.test.tsx` (new); `src/lib/hooks/useChat.capability.test.ts`

**Interfaces:**

- Consumes: Tasks 2 to 6.
- Produces:

```ts
// src/lib/chat/trip-turn.ts
export function noticeFor(ev: LociStreamEvent, sawSearch: boolean): TripNoticeData | undefined;
export const tripEditMessageId = (requestId: string) => `trip-edit-${requestId}`;
export const tripPickMessageId = (requestId: string) => `trip-pick-${requestId}`;
export const tripNoticeMessageId = (requestId: string) => `trip-notice-${requestId}`;
export interface ThreadTurn { requestId: string; text: string; sawSearch: boolean; beforeId?: string;
  intent?: "search"; tripId?: string | null }   // what the request was sent with
export function foldTripMessages(messages: ChatMessage[], ev: LociStreamEvent, turn: ThreadTurn, now?: Date): ChatMessage[];
export const HANDLED_MESSAGE = "That's already been handled.";

// src/lib/hooks/useChat.ts
ChatMessage.type gains "trip-edit" | "trip-pick" | "notice";
ChatMessage gains { tripEdit?: TripEditView; tripPick?: { title: string; candidates: TripCandidate[]; pickedTripId?: string };
  notice?: TripNoticeData; searchedInstead?: boolean; requestId?: string; requestText?: string;
  requestIntent?: "search"; requestTripId?: string | null };
useChat(opts) gains opts.onTripEdited?: (trip: Trip) => void;
useChat() returns also searchInstead(messageId: string): void; pickTrip(messageId: string, tripId: string): void; retry(messageId: string): void;
```

- **`noticeFor`**
  - `quotaReason === "edit_daily_limit"` gives `edit_limit` with the event's message.
  - `internalCode === EDIT_IN_FLIGHT` gives `in_flight`.
  - `transport && !sawSearch` gives `dropped`.
  - Anything else gives undefined.
- **`foldTripMessages`**
  - Returns the same array when nothing changes.
  - A `trip_edit` or `trip_pick` puts its message before `turn.beforeId` (the streaming placeholder). A message with that id already there is replaced in place, keeping `searchedInstead`.
  - A notice goes at the end.
  - Every message it adds carries `requestId`, `requestText`, `requestIntent` and `requestTripId` from `turn`; that is what `searchInstead`, `pickTrip` and `retry` re-send.
- **`useChat`**
  - Both `startStream` calls add `rendersTripEdit: true`.
  - The send path becomes one internal `send(text, o?: { intent?: "search"; tripId?: string | null; requestId?: string; userBubble?: boolean })`. `tripId: null` sends no trip id; undefined sends `opts.tripId?.()`. `sendMessage` calls it with the composer text and `requestId: retryIds.idFor(retryKey(text, opts.tripId?.()))`, where `retryIds` is this hook's own `createRetryIds()`.
  - `onStreamEvent` keeps plain per-turn flags (`sawSearch` from `isSearchEvent`, `sawComplete`, `tripCards`, `noticed`). It folds with `foldTripMessages`, and outside the updater calls `applyTripEdit(queryClient, view, { onTrip })` for a `trip_edit`.
  - `onTrip` forwards to `opts.onTripEdited` until the hook's owner is disposed (`onCleanup` sets a plain `disposed` flag), then does nothing: a toast's Undo can outlive the page.
  - A transport error that arrives after a trip card was shown this turn makes no notice and no error bubble: the edit did answer, so the turn ends as a `complete` would.
  - A turn that gets a notice shows only the notice: `finishWithError` still resets the loading state, but removes the placeholder instead of turning it into an error. The notice calls `retryIds.failed(key)`; a `complete` calls `retryIds.settled(key)`.
  - `finalizeStream`, before its existing branches:
    - trip cards and no proposals: drop the placeholder;
    - trip cards and proposals: the existing "Here's what I can change…" line, which then sits between the edit card and the proposal cards;
    - `sawComplete && !sawSearch` with no card, report, notice or content: the placeholder reads `HANDLED_MESSAGE`.
    - None of the three persists a local session or writes `completedStreamingSession`.
  - `send` keeps one plain `sending` flag, set when a request goes out and cleared when its turn ends (complete, error or stop). `sendMessage`, `searchInstead`, `pickTrip` and `retry` do nothing while it is set; `isLoading()` is a signal and is stale within a frame, so it cannot guard a double tap. The three re-sends add no user bubble.
    - `searchInstead` marks the message through a plain `Set` first, then `send(requestText, { intent: "search", tripId: null })` with a new id.
    - `pickTrip` sets `pickedTripId` and sends `{ tripId }` with a new id. If that send ends in an ordinary error, `pickedTripId` is cleared.
    - `retry` removes the notice and re-sends exactly what failed: the notice's `requestText`, `requestId`, `requestIntent` and `requestTripId`.
- **`/chat` route:** turn the nested `<Show>` chain into `<Switch>/<Match>` with `ChatMessage` as the fallback, and add matches for `trip-edit`, `trip-pick` and `notice` using `LazyTripCards`. A `trip-action` whose `proposal.tripId` differs from `tripQuery.data?.id` uses `BoundTripActionCard`.
- **TripChat:** the same three cards, drawn through `card`.
  - `useChat` gets `onTripEdited: (trip) => { if (trip.id === props.trip.id) props.onTripChanged?.(trip, "trip_edit") }`. That reaches `/itinerary`'s `tripView.adopt` on apply and on Undo, without editing that page.
  - A proposal for another trip uses `BoundTripActionCard`.
  - Change `emptyStateSubtitle` (TripChat.tsx:85) to exactly "Say what to add, move or drop." (owner, 2026-12-04). The old second sentence becomes untrue once auto-apply is on, and "Changes apply right away" would be untrue while the server flags are still off. The test in this task asserts it on the prop handed to `ChatInterface`, which draws the subtitle only once the chat is open.

- [ ] **Step 1: Update `useChat.capability.test.ts`:** both chat expectations become `[ClientCapability.HOTEL_COMPARISON, ClientCapability.TRIP_EDIT]`. The plain stream-service test stays `[]`.

- [ ] **Step 2: Write the failing tests** (`useChat.trip-edit.test.ts` reuses the capability test's mock block, except that its `~/lib/api/trips` mock spreads the real module through `importOriginal` so `mapTrip` is there for `toTripEditView`; it mocks `~/lib/trips/apply-trip-edit`, and scripts `streamChat` per call; `types()` is `chat.messages().map((m) => m.type)` after `flush()`)

```ts
// trip-turn.test.ts
it("classifies the three notices", () => {
  expect(
    noticeFor(
      {
        kind: "error",
        quotaReason: "edit_daily_limit",
        userMessage: "cap",
        internalCode: "ResourceExhausted",
        retryable: false,
      },
      false,
    ),
  ).toEqual({ kind: "edit_limit", message: "cap" });
  expect(noticeFor(inFlight, false)?.kind).toBe("in_flight");
  expect(noticeFor(transportError, false)?.kind).toBe("dropped");
  expect(noticeFor(transportError, true)).toBeUndefined();
});
it("folding the same trip_edit twice keeps one card, before the placeholder", () => {
  const once = foldTripMessages([user, placeholder], editEvent, turn);
  expect(once.map((m) => m.id)).toEqual([user.id, "trip-edit-r1", placeholder.id]);
  expect(
    foldTripMessages(once, { ...editEvent, eventId: "e9" }, turn).filter(
      (m) => m.type === "trip-edit",
    ),
  ).toHaveLength(1);
});

// useChat.trip-edit.test.ts
it("a trip_edit turn leaves one card, applies it, and saves no session", async () => {
  expect(types()).toEqual(["user", "trip-edit"]);
  expect(applyTripEdit).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("localChatSessions")).toBeNull();
  expect(sessionStorage.getItem("completedStreamingSession")).toBeNull();
});
it("a replay with new event ids does not add a second card", async () => {
  expect(types().filter((t) => t === "trip-edit")).toHaveLength(1);
});
it("a mixed turn reads: edit card, the proposals line, the proposal cards", async () => {
  expect(types()).toEqual(["user", "trip-edit", "assistant", "trip-action"]);
  expect(chat.messages()[2].content).toBe(
    "Here's what I can change on your trip — confirm the ones you want.",
  );
});
// Review Focus 2
it("Search instead sends one forced search, however often it is tapped", async () => {
  chat.searchInstead(cardId);
  chat.searchInstead(cardId);
  await flush();
  expect(streamChat).toHaveBeenCalledTimes(2);
  expect(request(1)).toMatchObject({
    intent: ChatIntent.SEARCH,
    message: "add a cafe to my Lisbon trip",
  });
  expect(request(1).tripId).toBeFalsy();
  expect(request(1).requestId).not.toBe(request(0).requestId);
  expect(card().searchedInstead).toBe(true);
  expect(types().filter((t) => t === "user")).toHaveLength(1);
});
it("a pick re-sends the message with the trip and a new id", async () => {
  chat.pickTrip(pickId, "t1");
  await flush();
  expect(request(1)).toMatchObject({ tripId: "t1", message: request(0).message });
  expect(request(1).requestId).not.toBe(request(0).requestId);
  expect(pick().tripPick!.pickedTripId).toBe("t1");
});
// Review Focus 5
it("a pick on a trip that is gone shows one error and re-opens the card", async () => {
  // the second stream throws new ConnectError("trip not found", Code.NotFound)
  chat.pickTrip(pickId, "t1");
  await flush();
  expect(pick().tripPick!.pickedTripId).toBeUndefined();
  expect(types().filter((t) => t === "error")).toHaveLength(1);
});
it("the edit limit is one notice, not an error", async () => {
  expect(types()).toEqual(["user", "notice"]);
  expect(chat.messages()[1].notice).toMatchObject({ kind: "edit_limit" });
});
it("Try again reuses the request id, however often it is tapped; other words get a new one", async () => {
  chat.retry(noticeId);
  chat.retry(noticeId);
  await flush();
  expect(streamChat).toHaveBeenCalledTimes(2);
  expect(request(1).requestId).toBe(request(0).requestId);
  expect(types().filter((t) => t === "notice")).toHaveLength(0);
  // then a different message is typed and sent:
  expect(request(2).requestId).not.toBe(request(0).requestId);
});
it("Try again on a dropped Search instead is still a search, with no trip", async () => {
  // bound to trip "t1"; turn 1 is an edit; searchInstead's stream drops before any event; then retry its notice
  expect(request(2)).toMatchObject({ intent: ChatIntent.SEARCH, requestId: request(1).requestId });
  expect(request(2).tripId).toBeFalsy();
});
it("a drop after the edit card shows no notice and no error", async () => {
  // stream: trip_edit, then every re-send drops
  expect(types()).toEqual(["user", "trip-edit"]);
});
it("the hook goes quiet once the chat is disposed", async () => {
  dispose!();
  applyTripEdit.mock.calls[0][2].onTrip({ id: "t1" } as Trip);
  expect(onTripEdited).not.toHaveBeenCalled();
});
it("a turn that is only `complete` says it was handled", async () => {
  expect(chat.messages().at(-1)!.content).toBe("That's already been handled.");
});
it("a stopped stream does not say it was handled", async () => {
  // no complete event: stopStreaming() before any event
  expect(chat.messages().some((m) => m.content === "That's already been handled.")).toBe(false);
});

// TripChat.trip-edit.test.tsx (mocks ~/lib/hooks/useChat and captures its opts)
it("hands the page its own trip's edit, and no other trip's", () => {
  opts.onTripEdited({ id: "page-trip" } as Trip);
  opts.onTripEdited({ id: "other" } as Trip);
  expect(onTripChanged).toHaveBeenCalledTimes(1);
  expect(onTripChanged).toHaveBeenCalledWith(
    expect.objectContaining({ id: "page-trip" }),
    "trip_edit",
  );
});
it("draws a proposal for another trip with the bound card", () => {
  expect(q("bound-trip-action")).not.toBeNull();
});
it("promises nothing about confirming", () => {
  // ~/components/ui/ChatInterface is mocked and its props captured
  expect(chatInterfaceProps.emptyStateSubtitle).toBe("Say what to add, move or drop.");
});
```

- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement the thread half of `trip-turn.ts`.**
- [ ] **Step 5: Change `useChat.ts`.**
- [ ] **Step 6: Change `routes/chat/index.tsx`.**
- [ ] **Step 7: Change `TripChat.tsx`.**
- [ ] **Step 8: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 9: Run `pnpm exec vp build && pnpm size`.** Expected: `/chat` and `/itinerary` within budget. If one is over, move more of the cards' imports behind `LazyTripCards`; if it is still over, stop and report.
- [ ] **Step 10: Commit** `feat(chat): trip edits in chat and trip chat`.

---

### Task 8: Dashboard and discover panels

**Files:**

- Modify: `src/lib/chat/trip-turn.ts`, `src/components/features/Dashboard/DeskHero.tsx` (:80-150), `src/routes/discover.tsx` (:250-425), `src/components/chat/LazyTripCards.tsx`
- Create: `src/components/chat/TripTurnPanel.tsx`
- Test: `src/lib/chat/trip-turn.test.ts`, `src/components/chat/TripTurnPanel.test.tsx`, `src/components/features/Dashboard/DeskHero.trip-edit.test.tsx` (new)

**Interfaces:**

- Consumes: Tasks 2 to 7; `streamWithEditRecovery` (Task 6).
- Produces:

```ts
// src/lib/chat/trip-turn.ts
export interface TripTurn { requestId: string; text: string; sawSearch: boolean; done: boolean; edit?: TripEditView;
  pick?: { title: string; candidates: TripCandidate[]; pickedTripId?: string };
  proposals: ActionProposal[]; searchedInstead: boolean; notice?: TripNoticeData;
  intent?: "search"; tripId?: string }   // what the current request was sent with; Try again re-sends them
export function foldTripTurnEvent(turn: TripTurn, ev: LociStreamEvent): TripTurn;   // idempotent; same object when nothing changes
export function tripTurnShown(turn: TripTurn): boolean;   // an edit, a pick, a proposal, a notice, or done with no search event
export function boxParams(requestId: string, extra?: { intent?: "search"; tripId?: string }):
  Pick<ChatStreamParams, "requestId" | "rendersTripEdit" | "intent" | "tripId">;
export function createTripTurn(qc: QueryClient): {
  turn: () => TripTurn | null;             // reactive; null until tripTurnShown
  current(): TripTurn | null;              // the plain variable: right in the frame that wrote it
  begin(text: string, requestId: string): void;
  resend(requestId: string, change?: { searchedInstead?: true; pickedTripId?: string; intent?: "search"; tripId?: string }): void;
  onEvent(ev: LociStreamEvent): boolean;   // true when the event was this turn's notice: the caller shows no error of its own
  reset(): void };

TripTurnPanel(props: { turn: TripTurn; onSearchInstead: () => void; onPick: (tripId: string) => void; onRetry: () => void });
```

- **`createTripTurn`**
  - Keeps the turn in a plain variable and mirrors it into a signal.
  - Calls `applyTripEdit(qc, view)` for a `trip_edit`.
  - `resend` continues the same turn under a new request: it sets `requestId`, resets `sawSearch` and `done`, and clears `notice`. `intent` and `tripId` are replaced by the `change` when it names them, and kept otherwise, so Try again repeats the request that failed.
  - A transport error after an edit or pick card is shown makes no notice and returns true: the turn already answered.
  - After an `isSearchEvent`, events belong to a search and leave the turn alone.
  - An ordinary error after a pick clears `pickedTripId` and returns false.
- **`TripTurnPanel`** (`trip-turn-panel`)
  - Order: the edit card, the pick card, the notice; then "Here's what I can change on your trip — confirm the ones you want." above a `BoundTripActionCard` per proposal; `HANDLED_MESSAGE` when there is nothing else.
  - An applied or dismissed proposal leaves the panel through the panel's own local set of ids.
  - `onSearchInstead` and `onPick` are guarded once, as the cards are.
- **DeskHero**
  - The stream call moves into `run(message, requestId, extra?: { intent?: "search"; tripId?: string })`, which spreads `boxParams(requestId, extra)`. The id is always the value just given to `begin` or `resend`, passed as an argument: `turn()` is a signal and still holds the old id in that frame.
  - A new submit takes `id = retryIds.idFor(retryKey(message))`, calls `tripTurn.begin(message, id)` and then `run(message, id)`, with the component's own `createRetryIds()`; a notice marks the key failed and a `complete` settles it, as in `useChat`.
  - `onEvent` feeds `tripTurn.onEvent`; when that returned true for the error, `onError` sets no `searchError`.
  - The panel sits under the box. Each handler makes its id once and uses it twice.
    - Search instead: `id = newRequestId()`, `resend(id, { searchedInstead: true, intent: "search", tripId: undefined })`, `run(text, id, { intent: "search" })`.
    - A pick: `id = newRequestId()`, `resend(id, { pickedTripId, tripId: pickedTripId })`, `run(text, id, { tripId: pickedTripId })`.
    - Try again: `t = tripTurn.current()`, `resend(t.requestId)`, `run(t.text, t.requestId, { intent: t.intent, tripId: t.tripId })`.
  - **Accepted, owner-facing (record it in the pull request):** on the dashboard a "Search instead" search navigates to its results on `start`, like any search from that box. The "Searched instead" card and its keep-the-change line are therefore never seen there. Chat and discover keep the card on screen.
  - `onStart` navigates as before; a handled turn never calls it.
- **Discover**
  - Swap `streamChatEvents` for `streamWithEditRecovery`, spread `boxParams(...)`, and pass each event to `tripTurn.onEvent` before the switch.
  - A `complete` with `tripTurnShown` only clears `isSearching` and the progress line.
  - An error the turn took sets no `searchError`.
  - Same panel, same three handlers.
  - Discover's stream call takes the same `(message, requestId, extra?)` shape as DeskHero's `run`.
  - Discover has no test file and mounting it is out of scope: `boxParams` and the panel are tested here, and the page itself is checked in Task 11 Step 3. This departs from design 6.8, which asks for a discover test; record it in the pull request.

- [ ] **Step 1: Write the failing tests**

```ts
// trip-turn.test.ts
it("boxParams always lists the capability", () => {
  expect(boxParams("r1")).toEqual({
    requestId: "r1",
    rendersTripEdit: true,
    intent: undefined,
    tripId: undefined,
  });
  expect(boxParams("r2", { intent: "search" }).intent).toBe("search");
});
it("folds an edit, then proposals, once each", () => {
  let t = foldTripTurnEvent(empty, editEvent);
  t = foldTripTurnEvent(t, proposalEvent);
  expect(foldTripTurnEvent(foldTripTurnEvent(t, editEvent), proposalEvent)).toEqual(t);
  expect(t.proposals).toHaveLength(1);
  expect(t.edit!.key).toBe("r1");
});
it("leaves a search alone once it has started", () => {
  const box = createTripTurn(qc);
  box.begin("3 days in Lisbon", "r1");
  box.onEvent({ kind: "start", sessionId: "s1", domain: "itinerary" });
  box.onEvent(transportError);
  flush();
  expect(box.turn()).toBeNull();
});
it("takes the edit limit as its own notice", () => {
  box.begin("add a cafe", "r1");
  expect(box.onEvent(limitError)).toBe(true);
  flush();
  expect(box.turn()!.notice!.kind).toBe("edit_limit");
});
// Review Focus 4
it("a replayed edit in the panel is applied through the same key", () => {
  box.begin("add a cafe", "r1");
  box.onEvent(editEvent);
  box.resend("r1");
  box.onEvent({ ...editEvent, eventId: "e9" });
  expect(applyTripEdit.mock.calls.map((c) => c[1].key)).toEqual(["r1", "r1"]);
});
it("resend keeps what the request was sent with unless told otherwise", () => {
  box.begin("add a cafe", "r1");
  box.onEvent(editEvent);
  box.resend("r2", { searchedInstead: true, intent: "search" });
  box.onEvent(transportError);
  box.resend("r2");
  expect(box.current()).toMatchObject({
    requestId: "r2",
    intent: "search",
    tripId: undefined,
    notice: undefined,
  });
});
// Review Focus 5
it("a pick that fails re-opens the pick card", () => {
  box.begin("add a cafe to my trip", "r1");
  box.onEvent(pickEvent);
  box.resend("r2", { pickedTripId: "t1" });
  expect(box.onEvent(notFoundError)).toBe(false);
  flush();
  expect(box.turn()!.pick!.pickedTripId).toBeUndefined();
});

// TripTurnPanel.test.tsx
// Review Focus 2
it("Search instead fires once", () => {
  q("trip-edit-search")!.click();
  q("trip-edit-search")?.click();
  expect(onSearchInstead).toHaveBeenCalledTimes(1);
});
it("draws the pick card and passes the pick on", () => {
  mount({ turn: pickTurn });
  rows()[0].click();
  expect(text()).toContain("Which trip do you mean?");
  expect(onPick).toHaveBeenCalledWith("t1");
});
it("draws the notice and passes Try again on", () => {
  mount({ turn: droppedTurn });
  q("trip-notice-retry")!.click();
  expect(text()).toContain("The connection dropped before Loci answered. Try again.");
  expect(onRetry).toHaveBeenCalledTimes(1);
});
it("says when a turn was already handled", () => {
  mount({ turn: { ...empty, done: true } });
  expect(text()).toContain("That's already been handled.");
});
it("puts proposals under their line, after the edit card", () => {
  mount({ turn: mixedTurn });
  expect(text().indexOf("Trip updated")).toBeLessThan(
    text().indexOf("Here's what I can change on your trip"),
  );
  expect(q("bound-trip-action")).not.toBeNull();
});

// DeskHero.trip-edit.test.tsx (the capability test's mocks, plus @solidjs/router's useNavigate)
it("a handled turn shows the panel and does not navigate", async () => {
  expect(sentRequest().capabilities).toEqual([ClientCapability.TRIP_EDIT]);
  expect(sentRequest().requestId).not.toBe("");
  expect(q("trip-turn-panel")).not.toBeNull();
  expect(navigate).not.toHaveBeenCalled();
});
it("a search still navigates on start", async () => {
  expect(navigate).toHaveBeenCalledTimes(1);
});
it("Try again sends the same request id", async () => {
  // first stream drops before any event; click trip-notice-retry
  expect(request(1).requestId).toBe(request(0).requestId);
});
it("a pick goes out under its own new request id, with the trip", async () => {
  // stream 1 answers with a pick card; click the first trip-pick-row
  expect(request(1).tripId).toBe("t1");
  expect(request(1).requestId).not.toBe(request(0).requestId);
});
it("Try again on a dropped Search instead is still a search", async () => {
  // stream 1: an edit card; click trip-edit-search; stream 2 drops before any event; click trip-notice-retry
  expect(request(2)).toMatchObject({ intent: ChatIntent.SEARCH, requestId: request(1).requestId });
  expect(request(2).tripId).toBeFalsy();
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the box half of `trip-turn.ts`.**
- [ ] **Step 4: Implement `TripTurnPanel.tsx` and add its lazy wrapper to `LazyTripCards.tsx`.**
- [ ] **Step 5: Wire DeskHero.**
- [ ] **Step 6: Wire discover.**
- [ ] **Step 7: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 8: Run `pnpm exec vp build && pnpm size`.** Expected: `/` and `/discover` within budget; otherwise as in Task 7.
- [ ] **Step 9: Commit** `feat(search): trip edit panel under the dashboard and discover boxes`.

---

### Task 9: Ask Loci

**Files:**

- Modify: `src/lib/api/assistant.ts` (:40-60), `src/lib/assistant/turns.ts`, `src/lib/assistant/session.ts`, `src/components/assistant/AssistantCards.tsx`, `src/components/assistant/AssistantOverlay.tsx` (:257-310)
- Test: `src/lib/assistant/turns.test.ts`, `src/lib/assistant/session.test.ts`, `src/components/assistant/AssistantOverlay.test.ts`; `src/lib/api/assistant.test.ts` (new)

**Interfaces:**

- Consumes: `toTripEditView` (Task 3), `applyTripEdit` (Task 4), `TripEditCard` via `LazyTripCards` (Task 5).
- Produces:

```ts
// assistant.ts
export const askRequest = (params: AskParams) => AskAssistantRequest;   // extracted from `ask`, with capabilities: [AssistantCapability.TRIP_EDIT]
// turns.ts
Card gains { kind: "trip-edit"; id: string; view: TripEditView };       // id = `trip-edit-${tripId}:${appliedVersion}`
// session.ts
createAssistantSession(api, speaker, hooks?: { onTripEdit?: (view: TripEditView) => void });
// AssistantCards.tsx
AssistantTripEditCard(props: { card: Extract<Card, { kind: "trip-edit" }>; onNavigate: () => void });
```

- `applyEvent`'s `tripEdited` case builds the view with key `${tripId}:${appliedVersion}` and an empty message, and adds the card once.
- The session calls `hooks.onTripEdit(view)` after `update`, outside the reducer. The overlay passes `(v) => applyTripEdit(queryClient, v)`.
- `AssistantTripEditCard` gives `TripEditCard` no `onSearchInstead`, and `onNavigate` closes the overlay.
- The re-plan limit needs no code here: `AssistantTripCard` already routes errors through `tripActionErrorMessage` (Task 5).

- [ ] **Step 1: Write the failing tests**

```ts
// assistant.test.ts
it("says it can draw trip edits", () => {
  expect(askRequest(params).capabilities).toEqual([AssistantCapability.TRIP_EDIT]);
});
// turns.test.ts
it("turns trip_edited into one card keyed by trip and version", () => {
  const ev = create(AssistantEventSchema, {
    event: {
      case: "tripEdited",
      value: {
        tripId: "t1",
        priorVersion: 3n,
        appliedVersion: 4n,
        summary: "Added LX Factory to day 2.",
      },
    },
  });
  const t = applyEvent(applyEvent(newTurn(1, "add LX Factory"), ev), ev);
  expect(t.cards).toHaveLength(1);
  expect(t.cards[0]).toMatchObject({
    kind: "trip-edit",
    id: "trip-edit-t1:4",
    view: { key: "t1:4", state: "applied" },
  });
});
// session.test.ts
it("hands an applied edit to the hook once, outside the reducer", async () => {
  expect(onTripEdit).toHaveBeenCalledTimes(1);
  expect(onTripEdit.mock.calls[0][0].key).toBe("t1:4");
});
// AssistantOverlay.test.ts
it("draws the edit card with Undo and no Search instead", async () => {
  expect(q("trip-edit")).not.toBeNull();
  expect(q("trip-edit-undo")).not.toBeNull();
  expect(q("trip-edit-search")).toBeNull();
});
it("a re-plan limit on confirm stays on the card", async () => {
  // api.confirm rejects ResourceExhausted with header replan_daily_limit
  expect(q("trip-action-plans")).not.toBeNull();
  expect(q("trip-action-error")!.textContent).toContain("AI re-plans");
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Extract `askRequest` and add the capability.**
- [ ] **Step 4: Add the card kind and the `tripEdited` case to `turns.ts`.**
- [ ] **Step 5: Add the `onTripEdit` hook to `session.ts`.**
- [ ] **Step 6: Add `AssistantTripEditCard` to `AssistantCards.tsx`.**
- [ ] **Step 7: Add its `<Match>` and the hook to `AssistantOverlay.tsx`.**
- [ ] **Step 8: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 9: Run `pnpm exec vp build && pnpm size`.** Expected: within budget (the overlay is its own lazy chunk; `totalJs` is the number to watch).
- [ ] **Step 10: Commit** `feat(assistant): applied trip edits in Ask Loci`.

---

### Task 10: Recents

**Files:**

- Modify: `src/lib/api/recents.ts` (:195-262), `src/lib/recents/types.ts`, `src/lib/recents/activity-link.ts`, `src/components/features/Recents/ActivityRow.tsx`, `ActivityTypeChips.tsx`, `src/routes/recents/index.tsx` (:15-23)
- Test: `src/lib/api/recents.test.ts`, `src/lib/recents/activity-link.test.ts`; `src/components/features/Recents/ActivityTypeChips.test.ts` (new)

**Interfaces:**

- Produces:

```ts
export type ActivityKind = "prompt" | "saved_itinerary" | "favourite" | "trip_edit";
interface ActivityEntry { tripId?: string /* plus the existing fields */ }
export const matchesActivityType = (entry: ActivityEntry, filterId: string): boolean;   // moved from the route into ActivityTypeChips.tsx
```

- The request sets `includeTripEdits: true`.
- `mapActivityEntry`: a row with `metadata.kind === "trip_edit"` gets `kind: "trip_edit"`, `detail: "trip_edit"` and `tripId` from `interaction.tripId`, else `metadata.trip_id`, else `entityId`.
- `activityHref`: `/trips/${encodeURIComponent(tripId)}`, or `/recents` with no trip id.
- `ActivityRow`: the badge is "Trip edit" with the `Map` icon the file already imports.
- Chip: `{ id: "trip_edit", label: "Trip edits", kind: "trip_edit" }`; `ActivityTypeOption.kind` becomes `ActivityKind`.

- [ ] **Step 1: Write the failing tests**

```ts
it("asks for trip edits", async () => {
  expect(client.getInteractionHistory.mock.calls[0][0].includeTripEdits).toBe(true);
});
it("maps a trip edit row", async () => {
  // interaction: { id: "i1", entityId: "t1", entityType: "trip_edit", tripId: "t1", description: "Edited Lisbon · 3 days", metadata: { kind: "trip_edit" } }
  expect(entries[0]).toMatchObject({
    kind: "trip_edit",
    tripId: "t1",
    label: "Edited Lisbon · 3 days",
  });
});
it("opens the trip", () => {
  expect(activityHref({ ...entry, kind: "trip_edit", tripId: "t1" })).toBe("/trips/t1");
  expect(activityHref({ ...entry, kind: "trip_edit", tripId: undefined })).toBe("/recents");
});
it("the Trip edits chip keeps only those rows", () => {
  expect(ACTIVITY_TYPE_OPTIONS.find((o) => o.id === "trip_edit")!.label).toBe("Trip edits");
  expect(matchesActivityType(editRow, "trip_edit")).toBe(true);
  expect(matchesActivityType(promptRow, "trip_edit")).toBe(false);
  expect(matchesActivityType(editRow, "itinerary")).toBe(false);
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Add `"trip_edit"` and `tripId` to `src/lib/recents/types.ts`.**
- [ ] **Step 4: Set the request flag and map the row in `src/lib/api/recents.ts`.**
- [ ] **Step 5: Add the `trip_edit` case to `activityHref`.**
- [ ] **Step 6: Add the badge to `ActivityRow.tsx`.**
- [ ] **Step 7: Add the chip and `matchesActivityType` to `ActivityTypeChips.tsx`; make the route import it.**
- [ ] **Step 8: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 9: Run `pnpm exec vp build && pnpm size`.** Expected: `/recents` within budget.
- [ ] **Step 10: Commit** `feat(recents): trip edit rows`.

---

### Task 11: Release check

No code. Each step records its result in the pull request description.

- [ ] **Step 1: The old server ignores the new fields.** From this worktree, with a one-off script that is not committed, open one `StreamChat` against `https://api.lociai.fyi` through `createConnectTransport` (JSON, the default, as `src/lib/connect-transport.ts` builds it) with `buildRequest({ message: "2 days in Porto", profileId, requestId: crypto.randomUUID(), rendersTripEdit: true, intent: "search" })` and the owner's session.
  - Expected: the first event is `start`, the stream ends on `complete`, and there is no `InvalidArgument`.
  - This needs the owner's credentials. If they are not available, hand the step to the owner; do not skip it.
- [ ] **Step 2: Record the JSON dependency.** Add one comment line above `createConnectTransport` in `src/lib/connect-transport.ts`: a v5.58 server ignores the new capability only because the web transport sends JSON; switching to the binary format would make it reject the request.
- [ ] **Step 3: Manual pass** against a server with the Phase 3 flags on (dev server plus a local API, or staging):
  - "add X, Y to my latest saved itinerary" on the dashboard shows the card under the box, with no navigation;
  - Undo works from the card and from the toast;
  - `/billing` usage does not move;
  - "Search instead" runs a search and the card reads "Searched instead";
  - a message that names two trips shows the pick card, and a pick re-sends;
  - the same from `/discover`, `/chat`, the trip chat on `/itinerary`, and Ask Loci;
  - Recents lists the edit and opens the trip.
- [ ] **Step 4: Commit** the comment: `docs(transport): old-server safety depends on JSON`.

---

### Task 12 (OPTIONAL, cuttable): "Add anyway" chip

Cut this task without touching any other. Places not found stay plain text.

**Files:**

- Modify: `src/components/chat/TripEditCard.tsx`
- Test: `src/components/chat/TripEditCard.test.tsx`

**Interfaces:**

- Consumes: `tripEdits.add`, `tripKeys`, `isTripConflict`, `rememberTrip` from `~/lib/api/trips`.
- Produces: `TripEditCard` gains `addStop?: typeof tripEdits.add` (tests).

- The chip shows per not-found line only when `!view.awaitsOwner` and the trip is in the cache (`queryClient.getQueryData(tripKeys.detail(tripId))`).
- A named day adds to that day. No named day opens a day picker (a native `<select>` of "Day N") first.
- The call is `add({ tripId, dayId, stop: { id: "", poiId: "", orderIndex: 0, name: query, notes: "" }, baseVersion: cached.version })`, then `rememberTrip`.
- The chip becomes the text "Added". A conflict shows "This trip changed. Try again."

- [ ] **Step 1: Confirm the server accepts a stop with a name and no place.** Read the `AddStop` validation in `/Volumes/PortableSSD/Work/production/apps/Loci/loci-connect-server`. If it rejects an empty `poi_id`, stop: cut the task and report.
- [ ] **Step 2: Write the failing tests**

```ts
it("offers Add anyway to the owner when the trip is cached", () => {
  expect(chips()).toHaveLength(1);
});
it("offers nothing to a co-planner or without the cached trip", () => {
  expect(chips()).toHaveLength(0);
});
it("adds a name-only stop to the named day at the cached version", async () => {
  chips()[0].click();
  await flush();
  expect(addStop).toHaveBeenCalledWith(
    expect.objectContaining({
      tripId: "t1",
      dayId: "d2",
      baseVersion: 4n,
      stop: expect.objectContaining({ name: "Pasteis de Belem", poiId: "" }),
    }),
  );
  expect(text()).toContain("Added");
});
it("asks for a day when none was named", () => {
  chips()[0].click();
  expect(q("trip-edit-day-select")).not.toBeNull();
});
it("a conflict says the trip changed", async () => {
  expect(text()).toContain("This trip changed. Try again.");
});
```

- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement the chip.**
- [ ] **Step 5: Run the tests, `pnpm typecheck`, `pnpm lint`, `pnpm exec vp build && pnpm size`.** Expected: pass.
- [ ] **Step 6: Commit** `feat(chat): add a place that was not found as a custom stop`.

---

### Task 13 (BLOCKED on the web `feat/live-day` merge): trip-page highlights

Do not start until `feat/live-day` is on `main`. This is the only task that may edit live-day files. It is designed against `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/web-live-day`:

- `src/components/trip/TripOverview.tsx`: `TripOverview(props: { page: TripPage })`; the row is drawn at :680.
- `src/components/trip/TripStopRow.tsx`: `TripStopRowProps` at :39; the root `<li>` at :243.
- `?view=overview` already opens Overview there (`viewFromParam` in `src/lib/trips/live-day-host.ts`, tested in `src/routes/trips/[id].day.test.tsx` "goes where the link says"). No routing work is needed.

**Files:**

- Modify: `src/components/trip/TripStopRow.tsx`, `src/components/trip/TripOverview.tsx`, `src/lib/analytics.ts`, `src/lib/trips/apply-trip-edit.ts`, `src/lib/hooks/useChat.ts`, `src/components/features/Dashboard/DeskHero.tsx`, `src/routes/discover.tsx`, `size-budget.json` (only if needed)
- Test: `src/components/trip/TripOverviewView.test.tsx`, `src/routes/trips/[id].day.test.tsx`, `src/lib/trips/apply-trip-edit.test.ts`

**Interfaces:**

- Consumes: `editHighlights`, `clearEditHighlights` (Task 3).
- Produces: `TripStopRowProps.highlight?: "added" | "changed"`; analytics events `trip_edit_applied`, `trip_edit_undone`, `trip_edit_search_instead`, `trip_pick_chosen`.

- `TripStopRow`'s `<li>` gets `data-stop-id={props.stop.id}`, and with `highlight` set a ring class and `data-highlight`.
- `TripOverview` reads `editHighlights(t.id)` in JSX and passes `highlight`. `added` wins over `changed`.
- The first highlighted row scrolls into view once per visit: `onSettled`, then `scrollIntoView({ block: "center" })` on the first `[data-highlight]`.
- Highlights clear on the first edit: `createEffect(() => trip()?.version, (v) => …)` calls `clearEditHighlights` when `v` is defined and differs from the highlights' `version`. The 10-minute expiry is already in the store.
- `capture` calls:
  - `trip_edit_applied` and `trip_edit_undone` in `apply-trip-edit.ts`, with `{ added, changed, unresolved }` counts and no text;
  - `trip_edit_search_instead` and `trip_pick_chosen` in `useChat.ts`, and in the Search instead and pick handlers of DeskHero and discover, each with `{ surface: "chat" | "dashboard" | "discover" }`.

- [ ] **Step 1: Rebase `feat/trip-edit-web` on `main` with live-day merged. Run `pnpm install`, `pnpm test`, `pnpm typecheck`.** Expected: pass. In particular the Task 4 test "apply writes the trip…" still passes against the version-guarded `rememberTrip`. Fix conflicts in this branch's own files only.
- [ ] **Step 2: Write the failing tests**

```ts
// TripOverviewView.test.tsx
it("rings the stops an edit added or changed", async () => {
  setEditHighlights("t1", { added: ["s1"], changed: ["s2"], version: 4n }); // the trip is at version 4n
  expect(row("s1").dataset.highlight).toBe("added");
  expect(row("s2").dataset.highlight).toBe("changed");
  expect(row("s3").dataset.highlight).toBeUndefined();
});
it("scrolls the first highlighted stop into view once", async () => {
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
});
it("drops the rings once the trip is edited again", async () => {
  // the trip query now answers version 5n
  expect(editHighlights("t1")).toBeUndefined();
  expect(row("s1").dataset.highlight).toBeUndefined();
});
// [id].day.test.tsx
it("opens a card's link on Overview with the rings on", async () => {
  // route: /trips/t1?view=overview, highlights set for s1
  expect(row("s1").dataset.highlight).toBe("added");
});
// apply-trip-edit.test.ts
it("reports an applied edit and its undo, with counts only", async () => {
  expect(capture).toHaveBeenCalledWith("trip_edit_applied", {
    added: 1,
    changed: 1,
    unresolved: 0,
  });
  expect(capture).toHaveBeenCalledWith("trip_edit_undone", expect.any(Object));
});
```

- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Add the four event names to `AnalyticsEvent`.**
- [ ] **Step 5: Add the `capture` calls in `apply-trip-edit.ts`.**
- [ ] **Step 5b: Add the `capture` calls in `useChat.ts`, `DeskHero.tsx` and `discover.tsx`.**
- [ ] **Step 6: Add `highlight` and `data-stop-id` to `TripStopRow`.**
- [ ] **Step 7: Read the highlights in `TripOverview`: the prop, the scroll, the clear.**
- [ ] **Step 8: Run the tests, then `pnpm test`, `pnpm typecheck`, `pnpm lint`.** Expected: pass.
- [ ] **Step 9: Run `pnpm exec vp build && pnpm size`.** If `/trips/[id]` is over, raise that one route by hand in `size-budget.json` by the measured overage plus 2 KB (CI reads about 1.8 KB higher than local), in its own `chore(size)` commit that states the number.
- [ ] **Step 10: Commit** `feat(trips): highlight the stops an AI edit touched`.
