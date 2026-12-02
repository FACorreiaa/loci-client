# Trip Tracking Phase 2a (web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the web client treat a Trip as the one saved itinerary. Saved lists kept trips. My trips gets Kept, Drafts and Recently deleted, with Undo. The trip editor can rename, add or remove days, take personal stop notes, and restore from history. Save, notes and the start date reach the server. All of it falls back to today's behaviour on a server that predates trip tracking.

**Architecture:**

- **Server check:** one probe (`ListTripVersions` on the nil UUID) decides whether the server is "new" or "old", and is cached per session. Any later Unimplemented response flips it to old.
- **API layer:** new filtered list keys sit under the existing `["trips","list"]` prefix. Mutations live in `lib/api/trips.ts`, plus an `evictTrip` helper. UI tasks build on that layer.
- **Saved:** a pure dedupe function decides which old bookmarks show as "Older saves".
- **Device copies:** a one-time reconcile pushes device-only notes and start dates to the server.

**Tech Stack:** SolidStart v2, TypeScript, `@tanstack/solid-query`, Connect-ES (`@buf/loci_loci-proto.bufbuild_es`), Kobalte primitives in `src/ui/`, Vite+ (`vp`) running Vitest with happy-dom and fake-indexeddb.

**Spec:** /Users/fernandocorreia/.claude/plans/synchronous-skipping-taco.md (Phase 2). The design and owner decisions are recorded under "Decisions" below.

## Global Constraints

- **Proto:** pin `@buf/loci_loci-proto.bufbuild_es` to `2.17.0-20261202090525-59eb00ae0c2b.1` (proto v5.58.0) with `npm run buf-update`, or by editing `package.json` and installing.
- **Old server:** the client works unchanged against a server without trip tracking, which answers Unimplemented on the new RPCs and ignores `ListTripsRequest.filter`. A capability of "old" or "unknown" means today's UI exactly, with none of the new controls.
- **Probe:** `ListTripVersions{tripId:"00000000-0000-0000-0000-000000000000", pagination:{page:1,pageSize:1}}`.
  - Unimplemented → `"old"`.
  - NotFound, InvalidArgument, PermissionDenied, FailedPrecondition or success → `"new"`.
  - Any other error → unknown: throw and cache nothing.
  - Never probe when signed out.
- **Owner-only:** every new RPC is owner-only on the server, including SetStopNote. Hide every new control unless `!trip.owner`. A co-planner or viewer sees a non-empty `userNote` read-only.
- **Notes:** `user_note` holds at most 2000 characters and is saved on blur or commit, never per keystroke. Each SetStopNote writes one of the 50 history snapshots the server keeps per trip.
- **Conflicts:** detect them by code with `isTripConflict` (`Code.FailedPrecondition`), never by message text.
- **Auto-keep:** the server keeps a draft on any edit. After a mutation, if `savedAt` changed, invalidate `tripKeys.list()`.
- **Days:** add and remove day only on single-city trips (`cities.length <= 1`). Removing the last remaining day is disabled.
- **Copy:** plain inline English in sentence case. Exact strings used:
  - "Trip deleted" with action "Undo"
  - "Deleted trips are removed after 30 days."
  - "Restore this version? Your current plan stays in history."
  - "This trip changed. Try again."
  - "Saved to your trips and on this device"
  - "continue your latest trip"
  - "Older saves"
  - "Remove day {n} and its {m} stops?"
- **Gate for every task:** `npm run test`, `npm run typecheck`, `npm run lint` and `npm run format:check` all pass.

## Decisions (owner, 2026-12-02)

1. **Rollout:** detect the server and fall back, so the client is safe in any deploy order.
2. **Saved → Itineraries:** kept trips (own trips only), then "Older saves". Older saves are bookmarks matched to no kept or deleted trip, with open and delete only.
3. **My trips chips:** Kept (default), Drafts and Recently deleted. Delete shows an Undo toast that calls RestoreDeletedTrip. Recently deleted rows have Restore.
4. **"Continue your latest trip":** fills the fallback slot. Priority is Today, then the next upcoming trip, then the latest kept trip (newest `savedAt`). Never show two trip bands.
5. **Save on a new server:** SetTripKept **and** BookmarkItinerary with `session_id`, so old iOS builds still see web saves. The twin is hidden by session id.
6. **Reconcile:** it keeps the trip of every device copy whose trip is still a draft.
7. **Twins after delete:** a deleted trip's twin bookmark stays hidden for the 30 days. After the purge it can reappear under Older saves until Phase 5. This is accepted.
8. **Not in this phase:** Recents routing by `trip_id` (Phase 5). Add to trip on itinerary stop cards and hotel cards.

## Review Focus

1. **A user deletes a trip from inside the editor.** The app navigates to `/trips`, and the Undo toast must survive the navigation and still restore the trip. Test in W4.
2. **The server changes under an open tab, old to new or new to old.** The Saved list must never go blank. A stale "new" flips to "old" on the first Unimplemented response, and "old" re-probes on window focus. Test in W2 and W5.
3. **Two accounts use the same browser.** The reconcile marker is per user. On sign-out the capability query is dropped, so account B never inherits account A's state. Test in W2 and W7.
4. **Another device edits the trip while this tab renames it or edits a day or note.** The stale version must refetch and say so, never silently drop the edit. Test in W8.
5. **A note is edited many times in a row.** Only commits count: one SetStopNote per blur, and none when the text is unchanged. Test in W8.

---

### Task W1: Proto bump and field mapping

**Files:**

- Modify: `package.json`, `package-lock.json` (via `npm run buf-update` or install)
- Modify: `src/lib/api/trips.ts` (`Trip`/`TripStop` types near :73 and :222, `mapTrip` :362, `toProtoTrip` :489)
- Test: `src/lib/api/trips-tracking-map.test.ts`

**Interfaces:**

- Produces:
  - `Trip.savedAt?: string` (ISO). Undefined means a draft.
  - `TripStop.userNote?: string`.
  - `mapTrip` fills both.
  - The stop mapping inside `toProtoTrip` carries `userNote`, but `toProtoTrip` never sends `savedAt`, which the server owns.

- [ ] **Step 1:** Bump the pin. Confirm `node_modules/@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.d.ts` contains `SetTripKeptRequest` and `savedAt`.
- [ ] **Step 2:** Write the failing tests:
  - `mapTrip maps savedAt to an ISO string and leaves it undefined on a draft`
  - `mapTrip maps userNote separately from notes`
  - `toProtoTrip does not send savedAt`
- [ ] **Step 3:** Run `npx vp test run src/lib/api/trips-tracking-map.test.ts`. Expect FAIL.
- [ ] **Step 4:** Implement the mapping.
- [ ] **Step 5:** Run the gate. Expect PASS.
- [ ] **Step 6:** Commit with `feat(trips): take proto v5.58.0 and map savedAt and userNote`.

### Task W2: Trip tracking capability

**Files:**

- Create: `src/lib/api/trip-capability.ts`
- Modify: `src/contexts/AuthContext.tsx` (drop the capability query on sign-out; confirm the path)
- Test: `src/lib/api/trip-capability.test.ts`

**Interfaces:**

- Produces:
  - `type TripTracking = "new" | "old" | "unknown"`
  - `probeTripTracking(client?: Pick<Client<typeof TripService>, "listTripVersions">): Promise<"new" | "old">`. It throws on an unknown result.
  - `tripCapabilityKey = ["trips","capability"] as const`
  - `useTripTracking(): () => TripTracking`
    - `"unknown"` while loading, on error, or when signed out.
    - `staleTime: Infinity` once the result is "new".
    - For "old": `staleTime` of 5 min and `refetchOnWindowFocus: true`.
  - `noteTripTrackingUnimplemented(qc: QueryClient, err: unknown): boolean`. When `err` is Unimplemented it sets the query data to "old" and returns true.

- [ ] **Step 1:** Write the failing tests, using a fake client that throws a `ConnectError` with each code:
  - `Unimplemented is old`
  - `NotFound is new`
  - `success is new`
  - `a network error throws and caches nothing`
  - `noteTripTrackingUnimplemented flips new to old`
  - `noteTripTrackingUnimplemented ignores other codes`
  - `signed out never probes`
  - `sign-out removes the capability query`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): detect whether the server has trip tracking`.

### Task W3: Filtered lists, tracking mutations, eviction

**Files:**

- Modify: `src/lib/api/trips.ts` (`tripKeys` :547-556, `useTrips` :565-578, `detailMutation` :696-709)
- Modify: `src/lib/trip-offline-cache.ts`
- Modify: `src/lib/itinerary-offline-store.ts`
- Modify: `src/routes/trips/[id].tsx:241-246` (switch `onMutationError` to `isTripConflict`)
- Test: `src/lib/api/trips-tracking.test.ts`, `src/lib/trip-offline-cache.test.ts`, `src/lib/itinerary-offline-store.test.ts` (fake-indexeddb)

**Interfaces:**

- Consumes: `noteTripTrackingUnimplemented` (W2).
- Produces:
  - **Types:** `type TripFilter = "kept" | "drafts" | "deleted"`.
  - **Query keys:**
    - `tripKeys.listFiltered(filter: TripFilter, includeMember: boolean)` = `["trips","list","filter",filter, includeMember ? "with-member" : "own"]`
    - `tripKeys.versions(id: string)` = `["trips","versions",id]`
    - Every list key starts with `["trips","list"]`.
  - **List hook:** `useTrips(opts?: { includeMember?: boolean; filter?: TripFilter; enabled?: () => boolean })`.
  - **`tripTracking` object of plain async calls.** Each returns `Promise<Trip>` except `remove`:
    - `setKept(tripId, kept)`
    - `rename({tripId,title,baseVersion})`
    - `remove(tripId): Promise<void>`
    - `restoreDeleted(tripId)`
    - `addDay({tripId,baseVersion,afterDayId?})`
    - `removeDay({tripId,dayId,baseVersion})`
    - `setStopNote({tripId,stopId,note,baseVersion})`
    - `listVersions(tripId): Promise<TripVersionRow[]>`
    - `restoreVersion({tripId,version,baseVersion})`
  - **Version rows:** `TripVersionRow = { version: bigint; createdAt: string; source: string; summary: string }`.
  - **Mutation hooks:**
    - `useSetTripKept`, `useRenameTrip`, `useDeleteTrip`, `useRestoreDeletedTrip`, `useAddDay`, `useRemoveDay`, `useSetStopNote`, `useRestoreTripVersion`.
    - Each one calls `noteTripTrackingUnimplemented` in its `onError`.
  - **Query hook:** `useTripVersions(id: () => string, enabled: () => boolean)`.
  - **Eviction:** `evictTrip(qc: QueryClient, tripId: string, userId?: string): Promise<void>`. It removes the detail and versions queries, filters the id out of every cached list, calls `removeCachedTrip`, then `detachTripFromDeviceCopies`, then invalidates `tripKeys.list()`.
  - **Offline helpers:**
    - `removeCachedTrip(id: string, userId?: string): void` in `trip-offline-cache.ts`.
    - `detachTripFromDeviceCopies(tripId: string): Promise<void>` in `itinerary-offline-store.ts`. It clears `tripId` and `tripSnapshot` on matching records.
  - **`detailMutation` change:** it invalidates `tripKeys.list()` when the returned trip's `savedAt` differs from the cached detail.

- [ ] **Step 1:** Write the failing tests:
  - `listFiltered keys differ per filter and all sit under list()`
  - `useTrips sends the filter enum and own-only when asked` (assert the request built)
  - `evictTrip removes the detail, the offline copy and the row from every list`
  - `detachTripFromDeviceCopies clears tripId and snapshot only on matching records`
  - `detailMutation invalidates lists when a draft becomes kept`
  - `useDeleteTrip on Unimplemented flips the capability to old`
  - `each request builder carries baseVersion` (rename, addDay, removeDay, setStopNote, restoreVersion)
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement. Map the filter to `TripListFilter.KEPT`, `DRAFTS` or `DELETED`, and send UNSPECIFIED when no filter is given.
- [ ] **Step 4:** Run the gate, including the existing `[id].tsx` tests. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): filtered lists, tracking mutations and eviction`.

### Task W4: My trips chips, row menu, Undo toast

**Files:**

- Modify: `src/routes/trips/index.tsx`
- Create: `src/components/trip/TripRowMenu.tsx`, `src/components/trip/RenameTripDialog.tsx`, `src/lib/trips/delete-with-undo.ts`
- Modify: `src/lib/toast-store.ts`, `src/components/toast/Toaster.tsx` (make sure the toaster is mounted at app level so it survives route changes)
- Test: `src/routes/trips/index.test.tsx`, `src/lib/toast-store.test.ts`, `src/lib/trips/delete-with-undo.test.ts`

**Interfaces:**

- Consumes: W2 `useTripTracking`; W3 `useTrips({filter})`, `tripTracking`, `evictTrip`, `useCopyTrip` (existing).
- Produces:
  - `Toast.ttlMs?: number`. A toast with `ttlMs` dismisses itself; one without it behaves as today.
  - `TripRowMenu(props: { trip: Trip; onRename(): void; onDuplicate(): void; onDelete(): void; onToggleKept(): void })`, using `ui/dropdown-menu`.
  - `RenameTripDialog(props: { trip: Trip; open: boolean; onClose(): void })`. The title is trimmed and must be 1–120 characters. On a conflict it shows "This trip changed. Try again." and refetches.
  - `deleteTripWithUndo(qc: QueryClient, trip: Trip, deps?: { remove; restoreDeleted }): Promise<void>`. It removes the trip, calls `evictTrip`, then shows the toast "Trip deleted" with action "Undo" and `ttlMs: 8000`. Undo calls `restoreDeleted`, then invalidates the lists and the detail.

- **Chips:**
  - Kept (default), Drafts, Recently deleted, stored in `?filter=kept|drafts|deleted`.
  - Shown only when the capability is "new". Otherwise the page renders exactly as today, with `useTrips({includeMember:true})`.
  - The Kept and Drafts chips use `includeMember: true`. Member rows show "Planning with {owner}" and get no menu.
- **Recently deleted rows:** not links. Each has a Restore button. The footer reads "Deleted trips are removed after 30 days."
- **Keep toggle label:** "Move to drafts" when kept, "Keep" when a draft.

- [ ] **Step 1:** Write the failing tests:
  - `chips are hidden and the list is unfiltered on an old server`
  - `the kept chip requests the KEPT filter`
  - `member rows have no menu`
  - `delete removes the row and Undo calls restoreDeleted`
  - `the undo toast survives a route change and still restores`
  - `a toast with ttlMs dismisses itself`
  - `rename rejects an empty title`
  - `deleted rows show Restore and the 30-day footer`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): kept, drafts and recently deleted with undo`.

### Task W5: Saved shows kept trips and Older saves

**Files:**

- Create: `src/lib/saved/older-saves.ts`
- Modify: `src/lib/saved/types.ts`, `src/lib/saved/collect.ts`, `src/lib/saved/use-saved-items.ts`, `src/routes/saved/index.tsx` (footer :182-188, `remove()` :44-63), `src/components/saved/SavedRow.tsx`
- Test: `src/lib/saved/older-saves.test.ts`, `src/lib/saved/use-saved-items.test.ts`

**Interfaces:**

- Consumes: W2 capability; W3 `useTrips({filter:"kept", includeMember:false})` and `useTrips({filter:"deleted", includeMember:false})`; W4 `TripRowMenu`.
- Produces:
  - `SavedItineraryItem.tripId?: string` and `SavedItineraryItem.legacy?: boolean`.
  - `tripsToSaved(trips: Trip[]): SavedItineraryItem[]`. Each item links to `/trips/:id` and takes `savedAt` from the trip.
  - `splitOlderSaves(bookmarks: SavedItinerary[], kept: Trip[], deleted: Trip[], offline: OfflineItinerary[]): SavedItinerary[]`. It returns the bookmarks to show as Older saves.

- **Dedupe rules.** A bookmark is dropped when any of these holds against kept or deleted trips:
  1. `bookmark.id` equals a trip id.
  2. `bookmark.sessionId` equals a trip's `sourceSessionId`, or any `cities[].sessionId` of the trip.
  3. The bookmark folds into a device copy under the existing `mergeSavedItineraries` rule (session, then title), and that copy's `tripId` is one of those trips.
  4. The bookmark has no session id, and its title (lowercased, trimmed, whitespace collapsed) equals a trip's normalised title.
- **On a new server:** kept trips come first, each with `TripRowMenu`. A device copy whose `tripId` is a kept trip folds into that trip's row and keeps its offline badge. Then comes the "Older saves" group, with open and delete only; delete calls DeleteBookmark and removes the device copy, as today. Reword the footer so it no longer says bookmarks keep the title only.
- **On an old or unknown server:** exactly today's rows and actions.

- [ ] **Step 1:** Write the failing tests:
  - `old server returns today's rows unchanged`
  - `rule 1 drops a bookmark whose id is a trip id`
  - `rule 2 drops a bookmark by source session`
  - `rule 2 drops a bookmark by a multi-city session`
  - `rule 3 drops a bookmark folded into a device copy of a kept trip`
  - `rule 4 drops a sessionless bookmark by normalised title`
  - `a deleted trip's bookmark stays hidden`
  - `an unmatched bookmark lands in older saves`
  - `capability flipping to old mid-session shows bookmarks, never an empty list`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(saved): list kept trips with older saves below`.

### Task W6: Save button, notes and start date reach the server

**Files:**

- Modify: `src/lib/itinerary/createTripView.ts` (confirm the path)
- Modify: `src/routes/itinerary/index.tsx` (`handleSave` :880-935, `saveMultiCity` :~832-875, the `updateItineraryMeta` calls :1375-1388)
- Modify: `src/components/itinerary/TripKit.tsx` (notes `onInput` :~521)
- Modify: `src/lib/itinerary-offline-store.ts` (record `tripId` on multi-city saves)
- Test: `src/routes/itinerary/save.test.ts` (extract `handleSave`'s decision logic into a testable `planSave` if needed), `src/components/itinerary/TripKit.test.tsx`

**Interfaces:**

- Consumes: W2 capability; W3 `tripTracking.setKept` and `setStopNote`; the existing `planApi.setDates` and `useSaveItinerary` (BookmarkItinerary, `lib/api/itineraries.ts:128` already accepts `session_id`).
- Produces:
  - **On the trip view:** `keep(): Promise<Trip | null>`, `setNote(stopName: string, note: string): Promise<void>` and `setStartDate(isoDate: string): Promise<void>`. All three go through the view's existing busy, adopt and conflict handling.
  - **On TripKit:** `onStopNoteCommit?(stopName: string, note: string)`, fired on blur and only when the text changed.
  - **Pure decision:** `planSave(input: { signedIn; tracking: TripTracking; trip?: Trip; sessionId }): Array<"device" | "keep" | "bookmark">`.

- **`handleSave` order:**
  1. Write the device copy, as today.
  2. If signed out, stop, as today.
  3. On a new server with an owned trip present:
     - `keep()`, then BookmarkItinerary with `session_id` (decision 5).
     - Status text: "Saved to your trips and on this device".
     - If `keep()` throws Unimplemented, flip the capability and bookmark only, within the same click.
  4. On a new server with no trip: call `fetchTripForSession` once. If a trip comes back, follow step 3. If not, BookmarkItinerary with `session_id`.
  5. On an old or unknown server: BookmarkItinerary, now including `session_id`.
- **Notes and start date**, on a new server with an owned trip:
  - A note commit calls `setNote`. Match the stop by name. When no stop or several stops match, keep the note on the device only.
  - A date change calls `setStartDate`, which sets end = start + day count − 1 through `planApi.setDates`.
  - The device meta is still written. TripKit reads notes and the start date from the trip when it has them; the server wins.
- **Multi-city:** the device copy also records `tripId: route().tripId`. On a new server with a trip id, call `setKept(tripId, true)`.
- **Saved state:** `isSaved = savedOffline() || !!trip()?.savedAt`.

- [ ] **Step 1:** Write the failing tests:
  - `new server keeps the trip and bookmarks with the session id`
  - `old server bookmarks with the session id and does not keep`
  - `Unimplemented from keep falls back to the bookmark in the same click`
  - `a note commit calls SetStopNote for the single stop with that name`
  - `an ambiguous stop name stays on the device`
  - `typing without blur sends nothing`
  - `multi-city save records and keeps route.tripId`
  - `isSaved is true for a kept trip with no device copy`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(itinerary): save keeps the trip, notes and dates go to the server`.

### Task W7: One-time reconcile of device copies

**Files:**

- Create: `src/lib/trips/reconcile-device-copies.ts`, `src/components/trip/DeviceCopyReconciler.tsx`
- Modify: `src/lib/itinerary-offline-store.ts` (add a `reconciledBy` field and an update helper), `src/app.tsx` (mount the reconciler once)
- Test: `src/lib/trips/reconcile-device-copies.test.ts` (fake-indexeddb and fake deps)

**Interfaces:**

- Consumes: W2 capability; W3 `tripTracking` (`setKept`, `setStopNote`); `fetchTrip`; `planApi.setDates`; W6 multi-city `tripId`.
- Produces:
  - `OfflineItinerary.reconciledBy?: Record<string, string>`, mapping user id to the ISO time it was reconciled.
  - `reconcileDeviceCopies(deps: { userId: string; list(): Promise<OfflineItinerary[]>; mark(id: string, userId: string): Promise<void>; fetchTrip(id): Promise<Trip>; setKept(id, kept): Promise<Trip>; setStopNote(a): Promise<Trip>; setDates(a): Promise<Trip>; onUnimplemented(): void; today: string }): Promise<{ pushed: number; skipped: number; aborted: boolean }>`.
  - `<DeviceCopyReconciler />`. It runs once per page load in `requestIdleCallback` (falling back to `setTimeout` at 2s), only when signed in with capability "new". Records are processed one at a time.

- **For each record that has a `tripId` and no `reconciledBy[userId]`:**
  1. Call `fetchTrip`. On NotFound, or when the trip has an `owner`, mark the record and skip it.
  2. If `savedAt` is absent, call `setKept(true)` (decision 6).
  3. Push each non-empty device note to the single stop whose normalised name matches, only when that stop's `userNote` is empty. Cut the note to 2000 characters. Carry the returned version into the next call.
  4. Push the start date only when the trip has none and the device date is today or later. End = start + day count − 1.
  5. Mark the record. Never delete device data.
- **Errors:**
  - FailedPrecondition: refetch, recompute and retry once. If it fails again, leave the record unmarked.
  - Unimplemented: call `onUnimplemented`, abort, and mark nothing.
  - Network error: abort and mark nothing.

- [ ] **Step 1:** Write the failing tests:
  - `fills an empty note and leaves a server note alone`
  - `skips an ambiguous stop name`
  - `chains versions across notes`
  - `retries once on a stale version`
  - `keeps a draft trip`
  - `NotFound marks only this user`
  - `a second user still reconciles a record the first user marked`
  - `Unimplemented aborts and marks nothing`
  - `never runs when the capability is old`
  - `a past start date is not pushed`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): push device-only notes and dates to the server once`.

### Task W8: Trip editor rename, days, notes, delete

**Files:**

- Modify: `src/routes/trips/[id].tsx`, `src/components/trip/TripHero.tsx` (action row :56-110), `src/components/trip/TripStopRow.tsx` (overflow menu :91-170, `WhyThisStop` :263/:351), `src/components/trip/TripDaySection.tsx`
- Create: `src/components/trip/StopNote.tsx`
- Test: `src/components/trip/StopNote.test.tsx`, `src/routes/trips/[id].tracking.test.tsx`

**Interfaces:**

- Consumes: W2; W3 hooks; W4 `RenameTripDialog` and `deleteTripWithUndo`; W9 `TripHistorySheet`.
- Produces:
  - `StopNote(props: { note?: string; editable: boolean; onCommit(note: string): void })`.
    - Shows a textarea with a counter out of 2000.
    - `onCommit` fires on blur only when the trimmed text changed.
    - In read-only mode it renders nothing for an empty note.

- **"More" menu** in the hero action row: Rename, History, Delete trip. Owner and new server only.
- **Delete trip:** confirm in a dialog, call `deleteTripWithUndo`, then navigate to `/trips`.
- **Edit mode, owner only, single-city only:**
  - "Add day" after the last day calls `addDay` with the last day's id.
  - "Remove day" sits in each day header. It confirms "Remove day {n} and its {m} stops?" and is disabled when only one day is left.
  - Day ids always come from the trip just adopted.
- **Stop overflow menu:** "Add note" or "Edit note". The note renders under `WhyThisStop`.
- **Conflicts** on rename, days or note: set the conflict banner and refetch, through the switched-over `isTripConflict`.

- [ ] **Step 1:** Write the failing tests:
  - `StopNote commits once on blur and not on input`
  - `StopNote does not commit unchanged text`
  - `StopNote enforces 2000 characters`
  - `a co-planner sees a note read-only and no More menu`
  - `day controls are hidden on a multi-city trip`
  - `remove day is disabled on the last day`
  - `a stale version on a note edit refetches and shows the conflict banner`
  - `an old server hides rename, days, notes and history`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): rename, days, notes and delete in the editor`.

### Task W9: History sheet

**Files:**

- Create: `src/components/trip/TripHistorySheet.tsx`, `src/lib/trips/version-labels.ts`
- Test: `src/components/trip/TripHistorySheet.test.tsx`, `src/lib/trips/version-labels.test.ts`

**Interfaces:**

- Consumes: W3 `useTripVersions` and `useRestoreTripVersion`; `ui/sheet`; `ui/dialog`.
- Produces:
  - `TripHistorySheet(props: { tripId: string; version: bigint; open: boolean; onClose(): void })`.
  - `versionSourceLabel(source: string): string`, which maps `editor`→"Edited", `note`→"Note", `rename`→"Renamed", `restore`→"Restored" and `chat`→"Loci". Anything else maps to "Saved".

- **Rows:** one page of 50 (the server keeps 50). Each row shows the summary, or "Version {n}" when the summary is empty, then the source label and a relative time.
- **Current version:** the row whose version equals the trip's version is tagged "Current" and has no Restore button.
- **Restore:** confirm "Restore this version? Your current plan stays in history.", then call `restoreVersion` with `baseVersion` set to the trip's version.
- **On FailedPrecondition:** refetch the trip and the versions, keep the sheet open, and show "This trip changed. Try again."

- [ ] **Step 1:** Write the failing tests:
  - `versionSourceLabel maps known values and defaults to Saved`
  - `rows show summary, label and relative time`
  - `an empty summary shows Version n`
  - `the current version has no Restore`
  - `Restore asks for confirmation with the agreed text`
  - `FailedPrecondition refetches and keeps the sheet open`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): version history with restore`.

### Task W10: Continue your latest trip

**Files:**

- Modify: `src/lib/dashboard/next-trip.ts`, `src/components/features/Dashboard/NextTripBand.tsx` (:25), `src/components/features/Dashboard/LoggedInDashboard.tsx` (:44-97)
- Test: `src/lib/dashboard/next-trip.test.ts` (extend the existing file if there is one)

**Interfaces:**

- Consumes: W1 `savedAt`; W2 capability.
- Produces:
  - `NextTrip.kind: "upcoming" | "latest-kept" | "latest-updated"`, replacing the boolean `upcoming`. Update every caller.
  - `pickNextTrip(trips: Trip[], now: Date, tracking: TripTracking): NextTrip | undefined`.

- **Priority:**
  1. Today, handled by the existing `!today()` guard, so only one band ever shows.
  2. The next upcoming trip.
  3. On a new server: the newest `savedAt`, with the kicker "continue your latest trip". With no kept trip, no band.
  4. On an old or unknown server: the latest updated trip, as today.

- [ ] **Step 1:** Write the failing tests:
  - `upcoming beats latest kept`
  - `latest kept is the newest savedAt, not updatedAt`
  - `a new server with only drafts shows no band`
  - `an old server keeps the latest-updated fallback`
  - `the band is hidden when a trip is in progress today`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(dashboard): continue your latest kept trip`.

### Task W11: Add to trip on place cards

**Files:**

- Modify: `src/components/trip/AddToTripButton.tsx`
- Create: `src/lib/trips/to-trip-poi.ts`
- Modify (each next to its `FavoriteButton`):
  - `src/components/results/ResultsList.tsx:119`
  - `src/components/results/PlaceDetail.tsx:307`
  - `src/components/results/ItineraryResults.tsx:241`
  - `src/components/DetailedItemModal.tsx:457`
  - `src/routes/nearme/index.tsx:490`
- Test: `src/components/trip/AddToTripButton.test.tsx`, `src/lib/trips/to-trip-poi.test.ts`

**Interfaces:**

- Consumes: W3 `useTrips({includeMember:false, enabled})` and the list invalidation.
- Produces:
  - `AddToTripButton(props: { poi: POI; size?: "sm" | "md" })`.
    - Renders nothing when signed out.
    - Loads trips only once opened.
    - Offers own trips only, with kept trips first.
    - Invalidates `tripKeys.list()` after an add.
    - Keeps today's `fetchTrip`-for-a-fresh-version step and its day picker.
  - `toTripPoi(item: unknown): POI | undefined`. It maps each surface's item shape to `POI` and returns undefined when there are no coordinates or name.

- **Excluded (decision 8):**
  - `components/itinerary/StopCard.tsx` and `StopActions.tsx`, whose stops are already on that trip.
  - `components/chat/HotelComparisonCard.tsx`, because a hotel is a stay.
  - `routes/preview/discover.tsx`, which is the signed-out preview.

- [ ] **Step 1:** Write the failing tests:
  - `renders nothing when signed out`
  - `does not fetch trips until opened`
  - `lists kept trips first and excludes member trips`
  - `invalidates lists after adding`
  - `toTripPoi maps each surface's item shape`
  - `toTripPoi returns undefined without coordinates`
- [ ] **Step 2:** Run them. Expect FAIL.
- [ ] **Step 3:** Implement and wire the five surfaces.
- [ ] **Step 4:** Run the gate. Expect PASS.
- [ ] **Step 5:** Commit with `feat(trips): add to trip from every place card`.

---

**Order:**

1. W1, then W2, then W3.
2. Then W4, W5, W6, W7, W9, W8, W10, W11.
   - W5 needs W4's menu.
   - W7 needs W6's device-record change.
   - W8 opens W9's sheet, so W9 comes before W8.

**Before release:** run the W2 probe once against prod (`api.lociai.fyi`) to confirm the old server answers Unimplemented and that no edge proxy rewrites it.
