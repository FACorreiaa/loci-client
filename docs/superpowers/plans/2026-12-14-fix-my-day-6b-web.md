# Fix my day 6b (web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On today's day, the web app shows four "Fix my day" chips. They appear on the dashboard Today band, the live day and today's Overview header. A tap fixes the day as one auto-applied trip edit with highlights and Undo; for a co-planner it sends a suggestion. Every request that can start a fix carries the device's time zone.

**Architecture:**

- **API and switch:** `lib/api/fix-day.ts` builds `FixDayRequest`. The switch is `Entitlements.fixMyDay`, read through the existing `["entitlements"]` query. An `Unimplemented` answer turns it off in the cache.
- **Edit view:** a `FixDayResponse` and chat's `TripEditPayload` fields 10–11 map onto the Phase 4 `TripEditView`. `applyTripEdit` then handles the cache, highlights, toast and Undo, as for any edit.
- **Chips:** one controller (`createFixDay`) and one component (`FixChips`), placed by three hosts. Each host supplies its own flush (reorder queue, then kept ticks) and tick drop.
- **Links:** `?fix=` only preselects a chip. It never calls `FixDay`.

**Tech Stack:** SolidJS 2 (`solid-js`, `@solidjs/web`, `@solidjs/router` 2), `@tanstack/solid-query` 6.0.0-rc.6 behind the app's `useAppQuery`, Connect-ES with `@buf/loci_loci-proto.bufbuild_es`, Vitest via `vite-plus/test` with happy-dom.

**Spec:**

- Design (binding): `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/phase3-issue-drafts/phase6bc-design.md`.
  - §1: findings.
  - §2: web caching.
  - §3: rows B1–B9.
  - §4: copy, used verbatim.
  - §6: risks.
  - §7: the owner's answers, which override everything else.
- Feature spec, client sections §1 and §7–§10: `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/fixday-read-server/docs/superpowers/specs/2026-12-09-fix-my-day-design.md`.

Work in `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/web-fix-day` (branch `feat/fix-my-day`, from main 5a4237f). All paths below are relative to it.

## Global Constraints

- **Proto.** Task 1 pins `@buf/loci_loci-proto.bufbuild_es` to the v5.62.0 build.
  - **`2.17.0-20261214122238-e506ed94070c.1`** is the v5.62.0 build (BSR commit e506ed94, tag v5.62.0 at 3402dc4b). Do not use `pnpm buf-update`: it installs the newest build, not a named one.
  - v5.62.0 adds `Entitlements.fix_my_day` and `string timezone` on `ChatRequest`, `ProposeTripChangeRequest` and `ApplyTripActionRequest`.
- **No new dependencies.**
- **A position read at a chip tap goes only into the `FixDay` request.** Chat keeps sending a real position (Task 10). Coordinates never reach `logger`, `capture`/PostHog, analytics properties, toasts, storage or the URL. `tap-position.ts` and the chips code import no logger, and they never log a request or an error object that holds one.
- **A chip never triggers a permission prompt.** `getCurrentPosition` runs only when `navigator.permissions` answers `"granted"`. Any other state, including no answer, means no position.
  - Never call `LocationContext.requestLocation` (10 s timeout, writes state).
  - Never call `watchLocation({ prompt: true })` from the chips.
- **Device zone.** Every send path calls `guessTimezone()` from `~/lib/locale`, which is `Intl.DateTimeFormat().resolvedOptions().timeZone`. That covers `FixDay`, chat `buildRequest`, `ProposeTripChange`, `ApplyTripAction` and the Ask Loci `ConfirmAction` (field 3 in v5.62.0).
  - Ask Loci's question already sends it (`src/lib/api/assistant.ts:56`); its confirm does not yet (Task 2).
  - Do not use `useLocale().timezone()`, which is the account's stored zone.
  - Do not fall back to `"UTC"`.
- **Copy.** All UI strings come from design §4, verbatim, through `src/lib/fixday/copy.ts` (Task 3).
  - Server summaries, `why` lines and the cap and `Aborted` messages are shown verbatim, never rewritten. A `FixDay` `InvalidArgument` is never shown raw; it maps to a client line (Task 5).
  - One line comes from a controller ruling (2026-12-14), not §4, and is shared with iOS verbatim: `Fix my day only works on today's plan.`
  - Times are never rebuilt from `FixChange` minutes, because the shipped `to_*` fields are not `optional` (design §1).
- **Switch.** `Entitlements.fixMyDay` is the only switch. There is no build flag or env flag.
- **Solid 2.** Read `/Volumes/PortableSSD/Work/production/apps/Loci/loci-client/node_modules/solid-js/skills/solid-2.0/SKILL.md` before writing Solid code; after Task 1's install it is also at `node_modules/solid-js/skills/solid-2.0/SKILL.md`.
  - Props are read, never destructured.
  - `createEffect(compute, apply)` takes two functions.
  - No signal writes in a memo, an effect compute or a component body.
  - Call `flush()` before asserting in tests.
- **No `useMutation` in the chips path.** `FixDay` and the fix suggestion are plain async calls, like `setStopLocked`. That avoids the same-frame hold described in `src/lib/api/authed-query.ts`.
- **Conflicts** are detected by code with `isTripConflict` (`Code.FailedPrecondition`), never by message text.
- **bigint.** A `TripEditView` and a proto response carry bigints. Keep them out of storage and URLs.
- **Commands.**
  - First: `vp install`.
  - Per task: `pnpm test <file>`, then `pnpm run typecheck`.
  - Before each commit: `pnpm run lint`, `pnpm run lint:solid` and `pnpm run format:check`.
  - Tasks that add UI to a route: `pnpm exec vp build && pnpm run size`.
  - Raise a route in `size-budget.json` only deliberately, in the same commit, naming the route in the message.
- **Commits.** Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Never use `--no-verify`. If the lint-staged hook fails for missing modules, run `vp install` and commit again.
  - Do not push.

## Review Focus

1. **Device today against city today.** The chips show by the device's calendar. Near midnight, or with a laptop on home time, the server answers `InvalidArgument` "invalid trip edit: fixes are for today only". Expected: the raw text is never shown. The line "Fix my day only works on today's plan." shows inline, nothing is applied, and the chips stay (Task 5).
2. **A second tap while a fix runs, or the server's `Aborted`.** Expected: one `FixDay` call. `Aborted` shows the server's sentence ("Still working on your last message. Try again in a moment."), never "Nothing was changed" (Task 5).
3. **"This is closed" when today has no OPEN stop.** Expected: no empty picker. The fix is sent with no stop, and the server's sentence shows (Task 5).
4. **A `?fix=closed` link whose stop is no longer OPEN, or that names no stop.** Expected: the picker opens on today with the next OPEN stop preselected, and nothing is sent. A stop that is not on today's day makes the link an ordinary `?swap=` (Tasks 5 and 8).
5. **A `?fix=` link when today cannot be fixed.** The trip does not cover today, today is a travel day, the reader is a viewer, or the switch is off. Expected: the link behaves as a plain link (or as `?swap=`), with no chip preset and no write (Task 8).

---

### Task 1: Proto v5.62.0, the FixDay API and the switch (B1)

**Files:**

- Modify: `package.json:26`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` (`minimumReleaseAgeExclude`)
- Create: `src/lib/api/fix-day.ts`, `src/lib/api/fix-day.test.ts`
- Modify: `src/lib/api/entitlements.ts`
- Create: `src/lib/api/entitlements.test.ts`
- Modify: `src/lib/query-client.ts:135-146` (`removeUserData`)

**Interfaces:**

- Produces (`src/lib/api/fix-day.ts`):
  - `type FixChip = "running_late" | "raining" | "closed" | "cut_one"`
  - `interface FixDayInput { tripId: string; dayId: string; chip: FixChip; stopId?: string; position?: { latitude: number; longitude: number }; baseVersion: bigint; requestId: string }`
  - `fixReasonOf(chip: FixChip): FixReason`
  - `fixDayRequest(i: FixDayInput): FixDayRequest`
  - `fixDayApi: { fixDay(i: FixDayInput): Promise<FixDayResponse> }`
- Produces (`src/lib/api/entitlements.ts`):
  - `Entitlements.fixMyDay: boolean`
  - `export function mapEntitlements(raw: Record<string, unknown>): Entitlements`
  - `entitlementsKey = ["entitlements"] as const`
  - `useFixMyDay(): () => boolean`, which is `data?.fixMyDay === true`: false while loading or signed out. A failed refetch keeps the last good `data`, so it keeps the last answer.
  - `useFixMyDayKnown(): () => boolean`, which is `!query.isPending` and lets a `?fix=` link wait.
  - `noteFixMyDayOff(qc: QueryClient, err: unknown): boolean`

- [ ] **Step 1: Install, pin the build and check its symbols**

```bash
vp install
# Append  || 2.17.0-20261214122238-e506ed94070c.1  inside the quoted @buf/loci_loci-proto.bufbuild_es entry
# of minimumReleaseAgeExclude in pnpm-workspace.yaml, then:
pnpm add @buf/loci_loci-proto.bufbuild_es@2.17.0-20261214122238-e506ed94070c.1
node --input-type=module -e "
const t = await import('@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js');
const c = await import('@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js');
const tz = (s) => s.fields.some((f) => f.localName === 'timezone');
if (!t.FixDayRequestSchema || !tz(c.ChatRequestSchema) || !tz(c.ProposeTripChangeRequestSchema) || !tz(c.ApplyTripActionRequestSchema)) process.exit(1);
console.log('ok');"
```

Expected: `ok`. If not, the build is not v5.62.0, so stop and report it to the controller.

- [ ] **Step 2: Write the failing tests**

`src/lib/api/fix-day.test.ts` (mock `~/lib/connect-transport` as `{ transport: {} }`):

```ts
const base: FixDayInput = {
  tripId: "t1",
  dayId: "d1",
  chip: "running_late",
  baseVersion: 4n,
  requestId: "r1",
};
it("always carries the device zone", () =>
  expect(fixDayRequest(base).timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone));
it("has no latitude or longitude when no position is given", () => {
  const req = fixDayRequest(base);
  expect(req.latitude).toBeUndefined();
  expect(req.longitude).toBeUndefined();
});
it("carries the position when one is given", () =>
  expect(fixDayRequest({ ...base, position: { latitude: 38.7, longitude: -9.1 } })).toMatchObject({
    latitude: 38.7,
    longitude: -9.1,
  }));
it("always sends the day, base version and request id", () =>
  expect(fixDayRequest(base)).toMatchObject({
    tripId: "t1",
    dayId: "d1",
    baseVersion: 4n,
    requestId: "r1",
  }));
it("maps each chip to its reason", () => {
  expect(fixReasonOf("running_late")).toBe(FixReason.RUNNING_LATE);
  expect(fixReasonOf("raining")).toBe(FixReason.RAINING);
  expect(fixReasonOf("closed")).toBe(FixReason.CLOSED);
  expect(fixReasonOf("cut_one")).toBe(FixReason.CUT_ONE);
});
it("sends a stop only for closed", () => {
  expect(fixDayRequest({ ...base, chip: "cut_one", stopId: "s1" }).stopId).toBeUndefined();
  expect(fixDayRequest({ ...base, chip: "closed", stopId: "s1" }).stopId).toBe("s1");
  expect(fixDayRequest({ ...base, chip: "closed" }).stopId).toBeUndefined();
});
```

`src/lib/api/entitlements.test.ts`:

```ts
it("reads fixMyDay, false when absent", () => {
  expect(mapEntitlements({ fixMyDay: true }).fixMyDay).toBe(true);
  expect(mapEntitlements({}).fixMyDay).toBe(false);
});
it("Unimplemented flips the cached switch off at once", () => {
  qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), fixMyDay: true });
  expect(noteFixMyDayOff(qc, new ConnectError("off", Code.Unimplemented))).toBe(true);
  expect(qc.getQueryData<Entitlements>(entitlementsKey)?.fixMyDay).toBe(false);
});
it("any other error leaves the switch", () => {
  qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), fixMyDay: true });
  expect(noteFixMyDayOff(qc, new ConnectError("x", Code.Internal))).toBe(false);
  expect(qc.getQueryData<Entitlements>(entitlementsKey)?.fixMyDay).toBe(true);
});
it("a signed-out null stays null", () => {
  qc.setQueryData(entitlementsKey, null);
  noteFixMyDayOff(qc, new ConnectError("off", Code.Unimplemented));
  expect(qc.getQueryData(entitlementsKey)).toBeNull();
});
it("sign-out drops the cached entitlements", () => {
  queryClient.setQueryData(entitlementsKey, mapEntitlements({ fixMyDay: true }));
  queryUtils.removeUserData();
  expect(queryClient.getQueryData(entitlementsKey)).toBeUndefined();
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm test src/lib/api/fix-day.test.ts src/lib/api/entitlements.test.ts`
Expected: FAIL. The new exports do not exist yet.

- [ ] **Step 4: Implement**

- **`fix-day.ts`:** `createClient(TripService, transport)`, as `stop-order.ts` does. Set `stopId` only for `"closed"` with an id; an explicit empty string is rejected by the server. Set `latitude`/`longitude` only from `position`. Set `timezone: guessTimezone()`.
- **`entitlements.ts`:** add `fixMyDay: Boolean(raw.fixMyDay)`. `useEntitlements` keys on `entitlementsKey`. Focus refetch is already the app default (`query-client.ts:65`), so add nothing for it.
- **`noteFixMyDayOff`:** writes with `setQueryData<Entitlements | null>(key, (old) => old ? { ...old, fixMyDay: false } : old)`.
- **`query-client.ts`:** add `"entitlements"` to `removeUserData`.

- [ ] **Step 5: Run the tests and the typecheck**

Run: `pnpm test src/lib/api/fix-day.test.ts src/lib/api/entitlements.test.ts && pnpm run typecheck`
Expected: PASS, and no type errors from the bump.

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-lock.yaml pnpm-workspace.yaml src/lib/api/fix-day.ts src/lib/api/fix-day.test.ts src/lib/api/entitlements.ts src/lib/api/entitlements.test.ts src/lib/query-client.ts
git commit -m "feat(fix-day): proto v5.62.0, FixDay request and the server switch

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Device zone on chat, suggestions, card confirms and Ask Loci confirms; the fix_day suggestion

Owner call 1(a) in design §7 has no B row; this task carries it. It also adds the `FixDayAction` suggestion that call 2(a) needs.

**Files:**

- Modify: `src/lib/streaming/chatStream.ts:361-384` (`buildRequest`), `src/lib/streaming/chatStream.test.ts`
- Modify: `src/lib/api/trip-actions.ts:25-35`
- Create: `src/lib/api/trip-actions.test.ts`
- Modify: `src/lib/api/trip-proposals.ts` (`SuggestedChange`, `toProtoAction`, `useProposeTripChange`), `src/lib/api/trip-proposals.test.ts`
- Modify: `src/lib/api/assistant.ts:62-67` (`assistantApi.confirm`, the only `confirmAction` call in `src`), `src/lib/api/assistant.test.ts`

**Interfaces:**

- Consumes: `FixChip` and `fixReasonOf` (Task 1).
- Produces:
  - `SuggestedChange` gains `| { kind: "fixDay"; dayId: string; chip: FixChip; stopId?: string }`.
  - `proposeRequest(i: { tripId: string; baseVersion: bigint; change: SuggestedChange }): ProposeTripChangeRequest`.
  - `proposeTripChange(i: same): Promise<TripProposal>`, a plain call that `useProposeTripChange` now wraps.
  - `applyRequest(proposalId: string, optionIndex: number | undefined, baseVersion: bigint): ApplyTripActionRequest`.
  - `confirmRequest(proposalId: string, optionIndex: number | undefined): ConfirmActionRequest` (in `assistant.ts`).

- [ ] **Step 1: Write the failing tests**

```ts
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
// chatStream.test.ts
it("every chat request carries the device zone", () =>
  expect(buildRequest({ message: "m" }).timezone).toBe(zone));
// trip-actions.test.ts (mock "@/lib/api" as { chatService: {} })
it("a card confirm carries the device zone", () =>
  expect(applyRequest("p1", undefined, 3n)).toMatchObject({
    proposalId: "p1",
    baseVersion: 3n,
    timezone: zone,
  }));
// trip-proposals.test.ts
it("a fix suggestion is a FixDayAction with the device zone", () => {
  const req = proposeRequest({
    tripId: "t1",
    baseVersion: 4n,
    change: { kind: "fixDay", dayId: "d1", chip: "raining" },
  });
  expect(req.timezone).toBe(zone);
  expect(req.action?.kind.case).toBe("fixDay");
  expect(req.action?.kind.value).toMatchObject({
    reason: FixReason.RAINING,
    dayId: "d1",
    stopId: "",
  });
});
it("every suggestion carries the device zone", () =>
  expect(
    proposeRequest({ tripId: "t1", baseVersion: 4n, change: { kind: "removeStop", stopId: "s1" } })
      .timezone,
  ).toBe(zone));
// assistant.test.ts: the question already sends it; pin it, and add it to the confirm
it("an Ask Loci question carries the device zone", () =>
  expect(askRequest(params).context?.timezone).toBe(zone));
it("an Ask Loci confirm carries the device zone", () =>
  expect(confirmRequest("p1", 0)).toMatchObject({
    proposalId: "p1",
    optionIndex: 0,
    timezone: zone,
  }));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/streaming/chatStream.test.ts src/lib/api/trip-actions.test.ts src/lib/api/trip-proposals.test.ts src/lib/api/assistant.test.ts`
Expected: FAIL on the zone, `fixDay` and confirm cases. The Ask Loci question case passes already.

- [ ] **Step 3: Implement**

- **`buildRequest`:** add `timezone: guessTimezone()`.
- **`tripActionApi.apply`:** sends `applyRequest(...)`, which adds the zone.
- **`assistantApi.confirm`:** sends `confirmRequest(...)`, which adds `timezone: guessTimezone()`.
- **`toProtoAction`:** gains a `fixDay` case, `{ reason: fixReasonOf(c.chip), dayId: c.dayId, stopId: c.stopId ?? "" }`. The proto ignores a zero `stop_id`.
- **`useProposeTripChange`:** `mutationFn` calls `proposeTripChange`.
- **`mapProposal`:** `kind` can now be `"fixDay"`. `TripActionCard` and `TripProposals` do not switch on it, so no change.

- [ ] **Step 4: Run the tests to verify they pass**

Same command. Expected: PASS. Then run `pnpm run typecheck`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/streaming/chatStream.ts src/lib/streaming/chatStream.test.ts src/lib/api/trip-actions.ts src/lib/api/trip-actions.test.ts src/lib/api/trip-proposals.ts src/lib/api/trip-proposals.test.ts src/lib/api/assistant.ts src/lib/api/assistant.test.ts
git commit -m "feat(fix-day): send the device zone on chat, suggestions and confirms

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Fix view mapping, the fix's stale Undo and the finish toast (B2)

**Files:**

- Create: `src/lib/fixday/copy.ts`
- Modify: `src/lib/quota-error.ts` (export `EDIT_LIMIT_FALLBACK`), `src/components/chat/TripNotice.tsx:26-28` (import it)
- Modify: `src/lib/trips/trip-edit.ts`, `src/lib/trips/trip-edit.test.ts`
- Modify: `src/lib/trips/apply-trip-edit.ts`, `src/lib/trips/apply-trip-edit.test.ts`. Its `view()` helper gains `fix: false, changes: []`.

`chatStream.ts` needs no change here: the `trip_edit` event already passes the proto payload through, and fields 10–11 come with the bump. Ask Loci (`lib/assistant/turns.ts:63`) goes through `toTripEditView` too.

**Interfaces:**

- Produces (`src/lib/fixday/copy.ts`), every value verbatim from design §4:
  ```ts
  export const FIX_COPY = {
    section: "Fix my day",
    suggest: "Suggest a fix",
    chips: {
      running_late: "Running late",
      raining: "Raining",
      closed: "This is closed",
      cut_one: "Cut one",
    },
    pickerTitle: "Which stop is closed?",
    pickerConfirm: "Fix it",
    working: "Fixing your day…",
    undoStaleFix:
      "This trip has changed since. Re-open the skipped stops on the day, or use History to go back.",
    hoursUnverified: "hours not verified",
    offline: "Fix my day needs a connection.",
    sent: "Sent to the trip's planner.",
    capFallback: EDIT_LIMIT_FALLBACK,
    plans: "See Pro plans",
    conflict: "This trip changed. Try again.",
    failed: "Couldn't fix the day. Nothing was changed.",
    off: "Fix my day isn't available right now.",
    dismiss: "Dismiss",
    notToday: "Fix my day only works on today's plan.", // controller ruling 2026-12-14; shared with iOS
  } as const;
  ```
  "Trip updated", "Undo", "Change undone" and the day-finished line already exist in `apply-trip-edit.ts` and `mark-toast.ts`; reuse them.
- Produces (`src/lib/trips/trip-edit.ts`):
  - `type FixChangeKindName = "retimed" | "moved_day" | "replaced" | "skipped" | "reordered"`
  - `interface FixLine { stopId: string; kind: FixChangeKindName; why: string; hoursUnverified: boolean; newStopId?: string }`
  - `interface FixFinish { points: number; dayFinished: boolean; tripFinished: boolean; dayId: string; dayNumber: number }`
  - `TripEditView` gains `fix: boolean`, `changes: FixLine[]` and `finish?: FixFinish`.
  - `fixDayView(res: FixDayResponse, at: { tripId: string; dayId: string; key: string }): TripEditView`

Rules:

- **`fixDayView` state:** `"applied"` when `priorVersion !== appliedVersion`; else `"unchanged"`, with `res.summary` verbatim.
- **`fixDayView` stops:** `changed` holds the trip's stops named by `changes[].stopId`; `added` holds those named by `newStopId`.
- **`fixDayView` flags:** `fix: true` and `canUndo: state === "applied"`. A replay has no `changes`, so `changes` is `[]` and Undo still works.
- **`toTripEditView`:** `fix = edit.changes.length > 0 || edit.finish !== undefined`.
- **The finish's day:** for `fixDayView`, it is `at.dayId`. For a chat payload, it is the day in the mapped trip that holds the first change that is not `MOVED_DAY` or `REPLACED` (those stops have left the day). When there is none, leave `finish` undefined.

- [ ] **Step 1: Write the failing tests**

`trip-edit.test.ts`:

```ts
it("an applied fix maps to applied with its why lines", () => {
  const v = fixDayView(
    fixRes({
      priorVersion: 3n,
      appliedVersion: 4n,
      summary: "Moved two stops.",
      changes: [
        { kind: FixChangeKind.SKIPPED, stopId: "s1", why: "Shut by the time you get there." },
      ],
    }),
    at,
  );
  expect(v).toMatchObject({
    state: "applied",
    fix: true,
    canUndo: true,
    summary: "Moved two stops.",
    key: "r1",
  });
  expect(v.changes).toEqual([
    {
      stopId: "s1",
      kind: "skipped",
      why: "Shut by the time you get there.",
      hoursUnverified: false,
    },
  ]);
  expect(v.changed.map((s) => s.id)).toEqual(["s1"]);
});
it("nothing to do keeps the server's words and offers no Undo", () =>
  expect(
    fixDayView(
      fixRes({
        priorVersion: 3n,
        appliedVersion: 3n,
        nothingToDo: true,
        summary: "You're on time. Nothing to fix.",
      }),
      at,
    ),
  ).toMatchObject({
    state: "unchanged",
    canUndo: false,
    summary: "You're on time. Nothing to fix.",
  }));
it("a replay carries no changes and can still be undone", () =>
  expect(fixDayView(fixRes({ priorVersion: 3n, appliedVersion: 4n }), at)).toMatchObject({
    state: "applied",
    changes: [],
    canUndo: true,
  }));
it("a replacement is added and tagged when its hours are unknown", () => {
  /* REPLACED s1→s9, hoursUnverified → added ids ["s9"], changes[0].hoursUnverified true */
});
it("the finish names the fixed day", () =>
  expect(
    fixDayView(
      fixRes({
        priorVersion: 3n,
        appliedVersion: 4n,
        finish: { pointsAwarded: 30, dayFinished: true },
      }),
      at,
    ).finish,
  ).toEqual({ points: 30, dayFinished: true, tripFinished: false, dayId: "d1", dayNumber: 1 }));
it("a chat payload with changes is a fix; one without is not", () => {
  expect(
    toTripEditView(
      payload({
        priorVersion: 3n,
        appliedVersion: 4n,
        trip: lisbon,
        changes: [{ stopId: "s2", why: "x" }],
      }),
      "",
      "r1",
    ).fix,
  ).toBe(true);
  expect(
    toTripEditView(payload({ priorVersion: 3n, appliedVersion: 4n, trip: lisbon }), "", "r1").fix,
  ).toBe(false);
});
it("a chat payload's finish takes the day of its first change", () => {
  /* finish on s2 → dayId "d2", dayNumber 2 */
});
```

`apply-trip-edit.test.ts`:

```ts
it("a stale Undo of a fix says how to re-open skipped stops", async () => {
  const v = view("rf", { fix: true });
  applyTripEdit(qc, v);
  deps.restoreVersion.mockRejectedValue(
    new ConnectError("trip version conflict", Code.FailedPrecondition),
  );
  await undoTripEdit(qc, v, deps);
  flush();
  expect(toastOf(v)?.title).toBe(FIX_COPY.undoStaleFix);
});
it("a stale Undo of any other edit keeps the History line", async () => {
  /* title "This trip has changed since. Use History on the trip to go back." */
});
it("a finish raises one day-finished toast, and not again on a replay", () => {
  const v = view("rf2", {
    fix: true,
    finish: { points: 30, dayFinished: true, tripFinished: false, dayId: "d1", dayNumber: 1 },
  });
  applyTripEdit(qc, v);
  applyTripEdit(qc, v);
  flush();
  expect(toasts.filter((t) => t.id === "field-day-d1").map((t) => t.title)).toEqual([
    "Day 1 finished · +30 field score",
  ]);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/trips/trip-edit.test.ts src/lib/trips/apply-trip-edit.test.ts`
Expected: FAIL. `fixDayView`, `fix` and `finish` do not exist yet.

- [ ] **Step 3: Implement**

- **Stale toast:** `undoTripEdit` uses `view.fix ? FIX_COPY.undoStaleFix : STALE_MESSAGE`.
- **Finish toast:** `applyTripEdit`'s first-apply path, after the edit toast, calls `toastForMark({ points, dayFinished, tripFinished }, { tripId, dayId, dayNumber })` when `view.finish` is set. The replay branch does not.
- **Cap copy:** `TripNotice` imports `EDIT_LIMIT_FALLBACK` from `~/lib/quota-error` instead of its own literal.

- [ ] **Step 4: Run the tests to verify they pass**

Run the Step 2 command, then `pnpm test src/components/chat`, then `pnpm run typecheck`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/fixday/copy.ts src/lib/quota-error.ts src/components/chat/TripNotice.tsx src/lib/trips/trip-edit.ts src/lib/trips/trip-edit.test.ts src/lib/trips/apply-trip-edit.ts src/lib/trips/apply-trip-edit.test.ts
git commit -m "feat(fix-day): map fixes onto the trip-edit view, with the fix stale line and finish toast

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Position at the tap (B3)

**Files:**

- Create: `src/lib/liveday/tap-position.ts`, `src/lib/liveday/tap-position.test.ts`
- Read only: `src/contexts/LocationContext.tsx` (`LiveFix`)

**Interfaces:**

- Produces:
  ```ts
  export const LIVE_FIX_MAX_AGE_MS = 60_000;
  export const TAP_POSITION_TIMEOUT_MS = 3_000;
  export interface TapCoords {
    latitude: number;
    longitude: number;
  }
  export interface TapPositionDeps {
    liveFix: () => LiveFix | null;
    permission: () => Promise<PermissionState | undefined>;
    getCurrentPosition: (
      ok: PositionCallback,
      err: PositionErrorCallback,
      opts: PositionOptions,
    ) => void;
    now: () => number;
  }
  export function browserTapDeps(liveFix: () => LiveFix | null): TapPositionDeps;
  export function tapPosition(deps: TapPositionDeps): Promise<TapCoords | undefined>; // never rejects
  ```

The order:

1. A live fix younger than `LIVE_FIX_MAX_AGE_MS`.
2. Otherwise, only when `permission()` is `"granted"`: one `getCurrentPosition` with `{ timeout: TAP_POSITION_TIMEOUT_MS, maximumAge: LIVE_FIX_MAX_AGE_MS }`, raced against a `TAP_POSITION_TIMEOUT_MS` timer.
3. Otherwise `undefined`.

`browserTapDeps.permission` wraps `navigator.permissions?.query({ name: "geolocation" })`. A missing API or a thrown error gives `undefined`. The result carries latitude and longitude only, with no accuracy or timestamp.

- [ ] **Step 1: Write the failing tests** (fake timers)

```ts
it("a live fix under 60 s old is used without asking the device", async () => {
  /* liveFix ts = now-30_000 → returns its coords; getCurrentPosition not called; permission not called */
});
it("a stale live fix with permission granted asks the device once", async () => {
  /* ts = now-61_000, "granted", gCP answers → coords; gCP called once with timeout 3000 */
});
it.each(["prompt", "denied", undefined])(
  "permission %s never calls getCurrentPosition",
  async (state) => {
    /* → undefined; gCP not called */
  },
);
it("a device that never answers resolves to none after 3 s", async () => {
  /* gCP never calls back; advanceTimersByTime(3000) → undefined */
});
it("a device error resolves to none", async () => {
  /* gCP calls err → undefined */
});
it("returns coordinates only", async () => {
  /* result keys equal ["latitude","longitude"] */
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/liveday/tap-position.test.ts`
Expected: FAIL. The module does not exist yet.

- [ ] **Step 3: Implement `tapPosition` and `browserTapDeps` in `src/lib/liveday/tap-position.ts`**

Clear the timer on both outcomes.

- [ ] **Step 4: Run the tests to verify they pass**

Same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/liveday/tap-position.ts src/lib/liveday/tap-position.test.ts
git commit -m "feat(fix-day): read the position at the tap without ever prompting

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The chips: who sees them, the controller and the component (B4)

**Files:**

- Create: `src/lib/fixday/eligible.ts`, `src/lib/fixday/eligible.test.ts`
- Modify: `src/lib/dashboard/today.ts` (add `isOpenStop` and `nextOpenStop`; `todayOf` is unchanged until Task 6), `src/lib/dashboard/today.test.ts`
- Modify: `src/lib/analytics.ts` (`AnalyticsEvent` gains `"fix_day_tapped" | "fix_day_finished"`)
- Create: `src/components/fixday/fix-day-controller.ts`, `src/components/fixday/fix-day-controller.test.ts`
- Create: `src/components/fixday/FixChips.tsx`, `src/components/fixday/FixChips.test.tsx`

**Interfaces:**

- Consumes:
  - From Task 1: `FixChip`, `FixDayInput`, `fixDayApi`, `useFixMyDay` and `noteFixMyDayOff`.
  - From Task 2: `proposeTripChange` and `SuggestedChange`.
  - From Task 3: `fixDayView`, `FIX_COPY`, `applyTripEdit`, `undoTripEdit` and `undoStatus`.
  - From Task 4: `tapPosition` and `browserTapDeps`.
  - Existing: `editQuotaReason` and `isTripConflict`.
- Produces (`src/lib/fixday/eligible.ts`):
  - `type FixRole = "owner" | "co_planner"`
  - `fixRole(trip: Pick<Trip, "owner" | "viewerRole">): FixRole | undefined`. The owner test is `dayAccessOf`'s: `!trip.owner && (trip.viewerRole ?? "owner") === "owner"`. A co-planner is `viewerRole === "co_planner"`.
  - `isFixDay(trip: Trip, dayId: string, now: Date): boolean`, which is `todayOf(trip, now)?.day.id === dayId && !day.travelDay`.
  - `fixChipsFor(trip: Trip, dayId: string, now: Date): FixRole | undefined`, which is `isFixDay ? fixRole : undefined`.
- Produces (`src/lib/dashboard/today.ts`):
  - `isOpenStop(s: TripStop): boolean`, which is `(s.mark ?? "open") === "open"`.
  - `nextOpenStop(stops: TripStop[], now: Date): TripStop | undefined`: by `orderIndex`, the first OPEN stop whose `startMinute >= now`'s minute, else the first OPEN stop.
- Produces (`src/components/fixday/fix-day-controller.ts`):
  ```ts
  export type FixPhase =
    | { kind: "idle" }
    | { kind: "picking"; stopId?: string }
    | { kind: "working"; chip: FixChip }
    | { kind: "done"; view: TripEditView }
    | { kind: "said"; text: string; plans?: boolean };
  export interface FixDayDeps {
    fixDay(i: FixDayInput): Promise<FixDayResponse>;
    /** Reads the trip again, writes it where the host reads it, resolves with it. */
    fetchTrip(tripId: string): Promise<Trip>;
    propose(i: { tripId: string; baseVersion: bigint; change: SuggestedChange }): Promise<unknown>;
  }
  export interface FixDayControllerInput {
    trip: () => Trip;
    dayId: () => string;
    role: () => FixRole;
    online: () => boolean;
    deps: () => FixDayDeps;
    position: () => Promise<TapCoords | undefined>;
    /** Pending reorder saves, then kept ticks. Errors are swallowed: the fix still goes. */
    flush?: () => Promise<void>;
    /** After an applied fix: forget kept ticks for these stops. */
    dropTicks?: (stopIds: string[]) => void;
    apply: (view: TripEditView) => void;
    switchedOff: (err: unknown) => boolean;
    track: (event: AnalyticsEvent, properties?: AnalyticsProperties) => void;
    now?: () => Date;
    newId?: () => string;
  }
  export function createFixDay(p: FixDayControllerInput): {
    phase: () => FixPhase;
    chosen: () => FixChip | undefined;
    busy: () => boolean;
    openStops: () => TripStop[];
    preset(chip: FixChip, stopId?: string): void; // never calls FixDay
    tap(chip: FixChip): void;
    pick(stopId: string): void;
    confirm(): void;
    cancel(): void;
    dismiss(): void;
  };
  ```
- Produces (`src/components/fixday/FixChips.tsx`). The host holds the controller, so a host that remounts its rows on every saved trip (Overview's keyed block, `TripOverview.tsx:458`) keeps the result row, Undo and a retry in flight:
  ```ts
  export type FixDayController = ReturnType<typeof createFixDay>;
  export interface UseFixDayInput {
    trip: () => Trip;
    dayId: () => string;
    role: () => FixRole;
    online: () => boolean;
    flush?: () => Promise<void>;
    dropTicks?: (stopIds: string[]) => void;
    onTrip?: (trip: Trip) => void;
    deps?: Partial<FixDayDeps>;
  }
  /** createFixDay with the app's defaults (below). Call it where the host is stable. */
  export function useFixDay(input: UseFixDayInput): FixDayController;
  export interface FixChipsProps {
    fix: FixDayController;
    role: FixRole;
    online: boolean;
    preset?: { chip: FixChip; stopId?: string };
  }
  export default function FixChips(props: FixChipsProps): JSX.Element;
  ```

Controller rules:

- **`tap`:** does nothing while `busy()` or offline.
  - `"closed"` with OPEN stops today opens `picking`, preselecting `nextOpenStop`'s id.
  - `"closed"` with no OPEN stop runs with no stop.
  - Every other chip runs at once.
- **`preset`:** sets `chosen`. For `"closed"`, it opens `picking` on the given stop when that stop is OPEN today, else on `nextOpenStop`.
- **A run** sets `working`, then calls Solid's `flush()` so the state lands before a host flush reaches a mutation (the `authed-query.ts` hold). It makes one `requestId = newId()` (default `crypto.randomUUID()`), used as the view key and reused on the retry.
- **The owner's run:**
  1. `await flush?.()`.
  2. `position()`.
  3. `fixDay({ ..., baseVersion: trip().version })`.
  4. Map the response with `fixDayView(res, { tripId, dayId, key: requestId })`.
  5. If the view is applied: `dropTicks?.(view.changes.map((c) => c.stopId))`, then `apply(view)`, then `done`.
  6. Otherwise: `said` with `view.summary`. Nothing is applied and no toast is raised.
- **The co-planner's run:** `propose({ tripId, baseVersion, change: { kind: "fixDay", dayId, chip, stopId } })`, then `said` with `FIX_COPY.sent`. No flush, no position and no Undo.
- **Errors, first match wins:**
  1. `switchedOff(err)`: `FIX_COPY.off`.
  2. `editQuotaReason(err) === "edit_daily_limit"`: `{ text: err.rawMessage || FIX_COPY.capFallback, plans: true }`.
  3. `isTripConflict(err)` on the first try: `fetchTrip`, then retry once with the returned trip's version and the same `requestId`. A second conflict says `FIX_COPY.conflict`.
  4. `InvalidArgument` whose message contains `"today only"`: `FIX_COPY.notToday`. Any other `InvalidArgument`: `FIX_COPY.failed`. The raw server text is never shown.
  5. `Aborted` with a `rawMessage`: show that message verbatim.
  6. Anything else: `FIX_COPY.failed`.
- **Analytics:** `track("fix_day_tapped", { reason: chip, role })`, then `track("fix_day_finished", { reason, outcome, changes })`. `outcome` is one of `"applied" | "nothing" | "sent" | "cap" | "conflict" | "off" | "refused" | "failed"`. Track nothing else.

Component rules:

- **Switch:** reads `useFixMyDay()`. When the switch is off, it renders nothing in `idle`, and only the message in `said`, so "Fix my day isn't available right now." stays visible after an Unimplemented.
- **Defaults (`useFixDay`):**
  - `deps.fixDay = fixDayApi.fixDay`.
  - `deps.fetchTrip`: `rememberTrip(qc, await fetchTrip(id))`.
  - `deps.propose`: `proposeTripChange`, then invalidate `proposalKeys.forTrip`.
  - `apply`: `applyTripEdit(qc, view, { onTrip: input.onTrip })`.
  - `switchedOff`: `noteFixMyDayOff(qc, err)`.
  - `position`: `tapPosition(browserTapDeps(useUserLocationIfAny()?.liveFix ?? (() => null)))`.
  - `track`: `capture`.
- **Preset:** an effect on `props.preset` calls `props.fix.preset(...)` once per value.
- **Layout:**
  - The label is `FIX_COPY.section` for the owner and `FIX_COPY.suggest` for a co-planner.
  - Four chip buttons have `aria-pressed={chosen() === chip}` and are disabled while offline or busy. When offline, a `FIX_COPY.offline` line shows.
  - `working` shows `FIX_COPY.working` in an `aria-live="polite"` region.
  - The picker is a radio list of `openStops()`, titled `FIX_COPY.pickerTitle`, with a `FIX_COPY.pickerConfirm` button.
  - The `done` row shows the summary and each `why`. A change with `hoursUnverified` gets a `FIX_COPY.hoursUnverified` tag.
  - Undo calls `undoTripEdit(qc, view)`. Once `undoStatus(view)` is `"undone"`, the row says "Change undone"; once it is `"stale"`, it says `FIX_COPY.undoStaleFix`.
  - The close button has `aria-label={FIX_COPY.dismiss}`.
  - `said` shows the text. With `plans`, it adds an `<a href="/pricing">` reading `FIX_COPY.plans`, for every plan, as Phase 4's edit-limit notice does.
- **Test ids:** `fix-chips`, `fix-chip-<chip>`, `fix-picker`, `fix-result`, `fix-said`, `fix-plans`, `fix-undo`.

- [ ] **Step 1: Write the failing pure tests**

`eligible.test.ts`:

```ts
it("the owner gets chips on today's day only", () => { expect(fixChipsFor(trip, "d1", today)).toBe("owner"); expect(fixChipsFor(trip, "d2", today)).toBeUndefined(); });
it("a travel day gets no chips", ...);
it("a co-planner gets suggestion chips; a viewer none", () => { /* owner set + co_planner → "co_planner"; viewer → undefined */ });
```

`today.test.ts`:

```ts
it("nextOpenStop never returns a done or skipped stop", () => { /* s1 done 09:00, s2 skipped 10:00, s3 open 08:00, now 08:30 → s3 */ });
it("nextOpenStop is undefined when nothing is open", ...);
```

- [ ] **Step 2: Write the failing controller tests** (fake `deps`; `createRoot` plus `flush()`)

```ts
it("applied: flushes, then sends, applies once and shows the row", async () => { /* calls order ["flush","fixDay"]; apply called once with state "applied"; phase done */ });
it("applied: drops kept ticks for the changed stops only", async () => { /* dropTicks called with ["s1","s2"] */ });
it("nothing to do shows the server's words and applies nothing", async () => { /* apply not called; phase {said,"You're on time. Nothing to fix."} */ });
it("the cap shows the server's message with plans, else the fallback", async () => { /* metadata x-loci-quota-reason: edit_daily_limit */ });
it("a conflict reads the trip again and retries once with its version and the same request id", async () => { /* fetchTrip once; second fixDay baseVersion 5n, same requestId */ });
it("a second conflict says the trip changed", async () => { /* said FIX_COPY.conflict; fixDay called twice */ });
it("Unimplemented turns the switch off and says so", async () => { /* switchedOff called; said FIX_COPY.off */ });
it("not today: the client line, never the raw server text", async () => { /* InvalidArgument "invalid trip edit: fixes are for today only" → said FIX_COPY.notToday ("Fix my day only works on today's plan."); apply not called */ });
it("any other InvalidArgument says Couldn't fix the day", async () => { /* InvalidArgument "invalid stop ID" → said FIX_COPY.failed */ });
it("Aborted: the server's sentence, not 'Nothing was changed'", ...);
it("a second tap while working makes no second call", async () => { /* tap twice before resolve → fixDay once */ });
it("offline: a tap sends nothing", ...);
it("closed opens the picker with today's OPEN stops and the next preselected", ...);
it("closed with no OPEN stop sends no stop", async () => { /* fixDay input.stopId undefined */ });
it("a preset never calls FixDay; a closed preset on a stop no longer OPEN preselects the next OPEN stop", ...);
it("a co-planner's tap is a suggestion: no flush, no position, no FixDay", async () => { /* propose change {kind:"fixDay", dayId:"d1", chip:"raining"}; said FIX_COPY.sent */ });
it("analytics carry the reason, role, outcome and count only", async () => {
  for (const [, props] of track.mock.calls) expect(Object.keys(props ?? {}).every((k) => ["reason", "role", "outcome", "changes"].includes(k))).toBe(true);
});
```

- [ ] **Step 3: Write the failing component tests** (happy-dom; mock `~/lib/api/entitlements` for `useFixMyDay`; pass fakes through `useFixDay`'s `deps`)

```ts
it("nothing to do shows the server text and raises no toast", ...);   // fix-said text; toasts.length 0
it("the cap shows the message and See Pro plans", ...);               // fix-plans href "/pricing"
it("offline disables every chip and says so", ...);                   // FIX_COPY.offline
it("switch off renders nothing", ...);
it("the result row shows why lines, the unverified tag, Undo and Dismiss", ...);
it("a co-planner sees 'Suggest a fix'", ...);
```

- [ ] **Step 4: Run them to verify they fail**

Run: `pnpm test src/lib/fixday src/lib/dashboard/today.test.ts src/components/fixday`
Expected: FAIL. The modules do not exist yet.

- [ ] **Step 5: Implement**

Implement `eligible.ts`, `isOpenStop`/`nextOpenStop`, the two analytics events, `createFixDay`, then `FixChips`, to the rules above. The controller writes its signals only from `tap`, `pick`, `confirm` and the async continuations. If dev reports an owned-scope write, use `createSignal(..., { ownedWrite: true })` as `components/liveday/controller.ts` does.

- [ ] **Step 6: Run the tests to verify they pass**

Run the Step 4 command, then `pnpm run typecheck && pnpm run lint:solid`.
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/fixday src/lib/dashboard/today.ts src/lib/dashboard/today.test.ts src/lib/analytics.ts src/components/fixday
git commit -m "feat(fix-day): chips component and controller with every inline state

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The Today band, with kept ticks flushed and dropped (B5)

`createTripMarks` exposes neither a flush nor a drop, and `Marks.flush` sends only `waiting`: a tick already on its way is not awaited. This task adds both, for the band and for Tasks 7–8.

**Files:**

- Modify: `src/lib/liveday/marks.ts` (`Marks.flush` also awaits sends in flight; new `Marks.drop`), `src/lib/liveday/marks.test.ts`
- Modify: `src/components/liveday/trip-marks.ts` (returns `flush` and `drop`)
- Modify: `src/lib/dashboard/today.ts` (`todayOf` uses `nextOpenStop`), `src/lib/dashboard/today.test.ts`
- Modify: `src/components/features/Dashboard/TodayBand.tsx`
- Create: `src/components/features/Dashboard/TodayBand.test.tsx`

**Interfaces:**

- Consumes: `FixChips`, `useFixDay` and `fixChipsFor` (Task 5).
- Produces:
  - `Marks.drop(stopIds: Iterable<string>): void` forgets each stop's unconfirmed tick: here, in `waiting`, and on the device. It then calls `onChange`.
  - `createTripMarks(...)` returns `flush: () => Promise<void>` and `drop: (stopIds: string[]) => void`.
  - Another tab reads a removed entry as "settled elsewhere" (`reconcile`). It briefly writes its old status, then rereads the trip and ends on the server's status. That is accepted.

Band rules:

- **Next:** `TripToday.next` is `nextOpenStop`. The Next block shows only when there is one. "Nothing planned today yet." shows only when the day has no stops.
- **Chips:** when `fixChipsFor(trip, day.id, new Date()) === "owner"`, the band draws `<FixChips fix={fix} role="owner" online={online()} />` under Next. The component body holds `const online = createOnline()` and `const fix = useFixDay({ trip, dayId, role: () => "owner", online, flush: marks.flush, dropTicks: marks.drop })`.
- **Ticks:** the band builds `createTripMarks` for `props.today.trip.id`:
  - `accountId`: `holdsSession(!!user(), getAuthToken()) ? currentOfflineUserId() : null`
  - `signedInAs: currentOfflineUserId`
  - `may: () => true`
  - `mark`: through `useMarkStop().mutate`
  - `onSaved` and `reread`: invalidate `tripKeys.list()`
  - `onRefused`: the Overview's "We couldn't save that tick. It is back to how it was." toast

- [ ] **Step 1: Write the failing tests**

```ts
// marks.test.ts
it("flush waits for a tick already on its way", async () => { /* set() with a pending mark promise; flush resolves only after it settles */ });
it("drop forgets a kept tick here and on the device, and leaves the others", () => { /* two kept; drop(["s1"]) → kept() 1; store has no s1 key; shown("s1","skipped") === "skipped" */ });
// today.test.ts
it("a done or skipped stop is never next", () => { /* todayOf(...).next is the first OPEN stop */ });
// TodayBand.test.tsx (mock useFixMyDay; render the real FixChips)
it("shows chips for the owner on today's day", ...);
it.each(["switch off", "travel day", "not the owner"])("no chips: %s", ...);
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/lib/liveday/marks.test.ts src/lib/dashboard/today.test.ts src/components/features/Dashboard/TodayBand.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement to the rules above**

- [ ] **Step 4: Run the tests to verify they pass, then check the size**

Run the Step 2 command, then `pnpm test src/components/liveday src/components/trip && pnpm run typecheck && pnpm exec vp build && pnpm run size`.
Expected: PASS, and `/` within budget. If `/` is over, raise only that route, deliberately, in this commit.

- [ ] **Step 5: Commit**

```bash
git add src/lib/liveday/marks.ts src/lib/liveday/marks.test.ts src/components/liveday/trip-marks.ts src/lib/dashboard/today.ts src/lib/dashboard/today.test.ts src/components/features/Dashboard/TodayBand.tsx src/components/features/Dashboard/TodayBand.test.tsx
git commit -m "feat(fix-day): chips on the Today band; next is the first open stop

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: The live day: chips, flush order and dropped ticks (B6)

On `/trips/:id`, the page passes `onTrip={() => {}}` (`routes/trips/[id].tsx:493`). The returned trip reaches the screen through the query cache instead: `applyTripEdit` calls `rememberTrip`, and the controller's `serverChanged` effect takes it up. `onTrip` is still passed through for hosts that keep their own copy.

**Files:**

- Modify: `src/components/liveday/controller.ts` (returns `flushForFix` and `dropTicks`), `src/components/liveday/controller.test.ts`
- Modify: `src/components/liveday/types.ts` (`LiveDayApi.fixDay?`, `LiveDayProps.fixPreset?`)
- Modify: `src/components/liveday/LiveDay.tsx` (chips under the header at `:877-922`), `src/components/liveday/LiveDay.test.tsx`
- Modify: `src/routes/trips/[id].tsx` (`dayApi.fixDay`)

**Interfaces:**

- Consumes: `Marks.flush`/`drop` through `createTripMarks` (Task 6), `FixChips`, `useFixDay` and `fixChipsFor` (Task 5), and `fixDayApi` (Task 1).
- Produces:
  - `LiveDayApi.fixDay?(input: FixDayInput): Promise<FixDayResponse>`. If it is left out, the day has no chips, so `routes/itinerary/index.tsx` shows none.
  - `LiveDayProps.fixPreset?: { chip: FixChip; stopId?: string }`
  - The controller gains `flushForFix(): Promise<void>`, which awaits the reorder queue's `flush()` and then the marks' `flush()`.
  - The controller gains `dropTicks(stopIds: string[]): void`.

LiveDay draws `<FixChips fix={fix} role={...} online={online()} preset={props.fixPreset} />` below the header when `props.api.fixDay` is set and `fixChipsFor(props.trip, props.dayId, new Date())` gives a role. Its body holds `const fix = useFixDay({ ..., deps: { fixDay: (i) => props.api.fixDay!(i), fetchTrip: (id) => props.api.fetchTrip(id) }, flush: ctl.flushForFix, dropTicks: ctl.dropTicks, onTrip: (t) => props.onTrip(t) })`.

`[id].tsx`'s `dayApi` gains `fixDay: (i) => fixDayApi.fixDay(i)`.

- [ ] **Step 1: Write the failing tests**

```ts
// controller.test.ts
it("flushForFix sends the waiting order, then the kept ticks", async () => { /* record calls: reorderStops resolves before markStop is called */ });
it("dropTicks replaces a kept tick on a changed stop; other kept ticks stay queued", () => { /* kept 2 → dropTicks(["s1"]) → keptTicks() 1 */ });
// LiveDay.test.tsx
it("shows the chips on today's day when the host can fix", ...);
it("no chips on another day, or when the host gives no fixDay", ...);
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/components/liveday/controller.test.ts src/components/liveday/LiveDay.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement to the interfaces above**

- [ ] **Step 4: Run the tests to verify they pass, then check the size**

Run the Step 2 command, then `pnpm test "src/routes/trips" && pnpm run typecheck && pnpm exec vp build && pnpm run size`.
Expected: PASS and within budget. The chips load in the live-day chunk.

- [ ] **Step 5: Commit**

```bash
git add src/components/liveday/controller.ts src/components/liveday/controller.test.ts src/components/liveday/types.ts src/components/liveday/LiveDay.tsx src/components/liveday/LiveDay.test.tsx "src/routes/trips/[id].tsx"
git commit -m "feat(fix-day): chips on the live day, flushing saves then ticks first

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Overview chips and `?fix=` links (B7)

**Files:**

- Modify: `src/components/trip/TripDaySection.tsx` (new `fixSlot` prop, drawn inside the header after the summary line)
- Modify: `src/components/trip/TripOverview.tsx` (today's section gets `fixSlot`), `src/components/trip/TripOverviewView.test.tsx`
- Modify: `src/lib/trips/live-day-host.ts` (`fixFromParam`), `src/lib/trips/live-day-host.test.ts`
- Modify: `src/routes/trips/[id].tsx:186-207` (swap effect), `:234` (`linkSays`), `:281` (`pointsIntoOverview`), `undecided`, and the `TripDayView` props; `src/routes/trips/[id].day.test.tsx`

**Interfaces:**

- Consumes: `FixChips`, `useFixDay`, `fixChipsFor` and `nextOpenStop` (Task 5); `useFixMyDay` and `useFixMyDayKnown` (Task 1); `marks.flush`/`drop` (Task 6); `LiveDayProps.fixPreset` (Task 7).
- Produces:
  - `TripDaySectionProps.fixSlot?: JSX.Element`
  - `fixFromParam(param: unknown): FixChip | undefined`, which maps `late`→`running_late`, `rain`→`raining`, `closed`→`closed` and `cut`→`cut_one`. The server sends `rain` and `closed` (`tripbrief/build.go:98,167`).

Overview rule: `TripOverview`'s body, outside the keyed `<Show when={plan()} keyed>`, holds `const fix = useFixDay({ trip, dayId: () => todayOf(trip()!, new Date())?.day.id ?? "", role, online, flush: marks.flush, dropTicks: marks.drop })`. The section for which `fixChipsFor(t, day.id, new Date())` gives a role gets `fixSlot={<FixChips fix={fix} role={...} online={online()} />}`. The default `deps` write the cache. A co-planner's chips send suggestions.

Link rule in `[id].tsx`:

- **While a `fix` param is present:** the swap effect returns `undefined`, `undecided()` is true, and `linkSays()` (`:234`) counts it, so a plain link's wait for suggestions does not apply. `pointsIntoOverview` (`:281`) is unchanged: a taken link writes `view=day`, which wins.
- **When it settles:** once `trip()` is loaded and `useFixMyDayKnown()` is true, a new effect decides:
  - **Takes the link** when `chip = fixFromParam(...)` exists, the switch is on, today is fixable (`todayOf(t, new Date())` plus `fixChipsFor`), and, for `closed`, the `swap` stop, when given, is on today's day. `?fix=closed` with no `swap` is taken, with the picker on the next OPEN stop.
  - **On take:** set a `fixPreset` signal to `{ chip, stopId: swap }`. Then call `setSearchParams({ fix: undefined, swap: undefined, view: "day", day: String(today.dayNumber) }, { replace: true })`, and pass `fixPreset()` to `TripDayView`.
  - **Otherwise:** call `setSearchParams({ fix: undefined }, { replace: true })` only. `?swap=` then runs exactly as it does today.
- **Nothing is sent** in either case.

- [ ] **Step 1: Write the failing tests**

```ts
// live-day-host.test.ts
it("reads the four fix words and nothing else", () => { expect(fixFromParam("rain")).toBe("raining"); expect(fixFromParam("closed")).toBe("closed"); expect(fixFromParam("x")).toBeUndefined(); expect(fixFromParam(undefined)).toBeUndefined(); });
// TripOverviewView.test.tsx
it("today's header carries the chips; other days do not", ...);
it("a co-planner's chips read 'Suggest a fix'", ...);
it("the result row stays after the fixed trip lands in the cache", ...);   // fix-result still shown after rememberTrip
// [id].day.test.tsx (mock fixDayApi.fixDay and chatService.proposeTripChange; trip with today = d1)
it("a ?fix=rain link opens today's day with Raining pressed and makes no write", ...);       // fixDay, proposeTripChange not called
it("?swap=s1&fix=closed opens the closed picker on s1", ...);
it("with the switch off, ?swap=s1&fix=closed opens the swap picker in Overview", ...);     // replacing s1, view overview
it("a ?fix= link on a trip with no fixable today opens as a plain link", ...);             // no fix-chips preset, no write
it("?fix=closed with no swap opens the picker on the next OPEN stop", ...);
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/lib/trips/live-day-host.test.ts src/components/trip/TripOverviewView.test.tsx "src/routes/trips/[id].day.test.tsx"`
Expected: FAIL.

- [ ] **Step 3: Implement to the rules above**

- [ ] **Step 4: Run the tests to verify they pass, then check the size**

Run the Step 2 command, then `pnpm test "src/routes/trips" src/components/trip && pnpm run typecheck && pnpm exec vp build && pnpm run size`.
Expected: PASS, and `/trips/[id]` within budget.

- [ ] **Step 5: Commit**

```bash
git add src/components/trip/TripDaySection.tsx src/components/trip/TripOverview.tsx src/components/trip/TripOverviewView.test.tsx src/lib/trips/live-day-host.ts src/lib/trips/live-day-host.test.ts "src/routes/trips/[id].tsx" "src/routes/trips/[id].day.test.tsx"
git commit -m "feat(fix-day): Overview chips on today's header and ?fix= links

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Draw edit highlights (B8)

**Files:**

- Modify: `src/lib/trips/edit-highlights.ts`, `src/lib/trips/edit-highlights.test.ts`
- Modify: `src/components/liveday/StopRow.tsx`, `src/components/liveday/LiveDay.tsx`, `src/components/liveday/LiveDay.test.tsx`
- Modify: `src/components/trip/TripStopRow.tsx`, `src/components/trip/TripOverview.tsx`

**Interfaces:**

- Produces:
  - `highlightOf(tripId: string, stopId: string): "added" | "changed" | undefined`. It is a reactive read; `added` wins.
  - `StopRowProps.highlight?` and `TripStopRowProps.highlight?`, both `"added" | "changed"`.
- The rows hold no trip id. The parents pass `highlight={highlightOf(trip.id, stop.id)}`.
- A highlighted row's `<li>` carries `data-edit-highlight={props.highlight}` and a ring: `ring-2 ring-primary/50` for added, `ring-2 ring-accent/50` for changed. It adds no new text.

- [ ] **Step 1: Write the failing tests**

```ts
// edit-highlights.test.ts
it("highlightOf names added and changed stops, and nothing after clear", () => {
  /* set {added:["a"],changed:["c"]} → "added","changed",undefined; clear → undefined */
});
// LiveDay.test.tsx
it("a changed stop carries the mark and loses it on clearEditHighlights", () => {
  setEditHighlights("t1", { added: [], changed: ["s2"], version: 5n });
  flush();
  expect(row("s2").dataset.editHighlight).toBe("changed");
  clearEditHighlights("t1");
  flush();
  expect(row("s2").dataset.editHighlight).toBeUndefined();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/lib/trips/edit-highlights.test.ts src/components/liveday/LiveDay.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `highlightOf`, both row props and both parents' wiring**

- [ ] **Step 4: Run the tests to verify they pass**

Run the Step 2 command, then `pnpm test src/components/trip && pnpm run typecheck`.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/trips/edit-highlights.ts src/lib/trips/edit-highlights.test.ts src/components/liveday/StopRow.tsx src/components/liveday/LiveDay.tsx src/components/liveday/LiveDay.test.tsx src/components/trip/TripStopRow.tsx src/components/trip/TripOverview.tsx
git commit -m "feat(trip-edit): draw edit highlights on live-day and Overview rows

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: No fake position in chat and the desk (B9), and the full check

The server accepts a chat request with no `user_location`. It falls back to the search profile's position (`chat/service/chat_process_stream.go:117`), so design §6's open check is settled.

**Files:**

- Modify: `src/lib/hooks/useChat.ts:236-241`, `src/lib/hooks/useChat.trip-edit.test.ts`
- Modify: `src/components/features/Dashboard/DeskHero.tsx:74-77,137-140`, `src/components/features/Dashboard/DeskHero.trip-edit.test.tsx`. Its `useUserLocation` mock gains `liveFix: () => null`.

**Interfaces:**

- Both files define `requestLocation(): { userLat: number; userLon: number } | undefined`. It reads `liveFix() ?? userLocation()` at send time, and gives `undefined` when there is neither. The Lisbon literals `38.7223`/`-9.1393` go.
- `startStream` and `buildRequest` already treat a missing `userLocation` as unset.

- [ ] **Step 1: Write the failing tests**

```ts
// DeskHero.trip-edit.test.tsx
it("sends no userLocation without a real position", async () => { /* streamChat request .userLocation undefined */ });
it("prefers the live fix over the position read at load", async () => { /* liveFix {38.71,-9.14}, userLocation {41.1,-8.6} → userLocation {latitude:38.71, longitude:-9.14} */ });
// useChat.trip-edit.test.ts
it("a chat send has no userLocation without a real position", ...);
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/components/features/Dashboard/DeskHero.trip-edit.test.tsx src/lib/hooks/useChat.trip-edit.test.ts`
Expected: FAIL. Lisbon is sent today.

- [ ] **Step 3: Implement `requestLocation` in both files**

- [ ] **Step 4: Run the tests to verify they pass**

Same command. Expected: PASS.

- [ ] **Step 5: Run the full check**

Run: `pnpm run typecheck && pnpm run lint && pnpm run lint:solid && pnpm run format:check && pnpm test && pnpm exec vp build && pnpm run size && grep -rnE "logger|capture\(" src/lib/liveday/tap-position.ts src/components/fixday/ | grep -iE "lat|lon|position|coords"`
Expected: every command passes. The final `grep` prints nothing; if it prints a line, a coordinate is reaching a log or analytics call.

- [ ] **Step 6: Commit**

```bash
git add src/lib/hooks/useChat.ts src/lib/hooks/useChat.trip-edit.test.ts src/components/features/Dashboard/DeskHero.tsx src/components/features/Dashboard/DeskHero.trip-edit.test.tsx
git commit -m "fix(chat): send no made-up Lisbon position; prefer the live fix

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
