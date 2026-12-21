# Trip progress, Phase 3 (web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A kept trip on the web shows how much of it has been seen, carries a lasting Finished stamp, lists what it earned, and opens a "Pick up where you left off" walk of only the open and skipped stops of one city.

**Architecture:**

- **Derived on the client.** Progress, the card line and the stamp copy are pure functions of the trip the app already holds (`src/lib/trips/progress.ts`). The server adds four read-only fields (`finishedAt`, `walkVisits`, `statusAt`, `fromHistory`) and one owner-only read (`GetTripProgress`).
- **Leftovers is a mode of the live day, not a new screen.** `LiveDayProps.leftovers` switches the one controller (`createLiveDay`) to a day built by `leftoversDayOf()`. The stop list, its order and the "skipped comes back" set are frozen when the walk opens. Ticks go through the existing marks queue with each stop's real day id.
- **One switch.** `Entitlements.tripProgress`, read through the existing `["entitlements"]` query and turned off in the cache on `Unimplemented`, exactly as `fixMyDay` is.

**Tech Stack:** SolidJS 2 (`solid-js`, `@solidjs/web`, `@solidjs/router` 2), `@tanstack/solid-query` 6.0.0-rc.6 behind `useAppQuery`, Connect-ES with `@buf/loci_loci-proto.bufbuild_es` 2.17.0-20261217154902-76d8606664a4.1 (proto v5.64.0, already pinned in commit b30dc5e), Vitest via `vite-plus/test` with happy-dom.

**Spec:**

- Approved plan (binding; owner decisions 1–9 are final): `/Users/fernandocorreia/.claude/plans/ethereal-humming-quilt.md`. Sections: Leftovers walk, UI, Contract, Phase 3.
- Full design, with older file:line citations: `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/phase3-issue-drafts/trip-progress-design.md`. Where it and the approved plan differ, the approved plan wins.
- What the merged server does (loci-connect-api PR #209, authoritative for API behaviour): `/private/tmp/claude-501/s/392290883433/scratchpad/pr-body.md`.

Work in `/Volumes/PortableSSD/Work/production/apps/Loci/.worktrees/trip-progress-web` (branch `feat/trip-progress-web`, off origin/main e875357, proto bump b30dc5e on top). All paths below are relative to it. There is no task for the proto bump: it is done.

## Global Constraints

- **Switch.** `Entitlements.tripProgress` is the only switch. No build flag, no env flag. With it false, or after any trip-progress call answers `Unimplemented`, every surface in this plan draws nothing and sends nothing, and the page is what it is on main today. The one exception is the 0-point toast copy in Task 4, which the always-on server change requires.
- **Owner only.** `GetTripProgress`, `MarkSeenStops`, Pick up and the leftovers walk are for the trip's owner (`!trip.owner`). Non-owners always read `fromHistory` false; never infer history from anything else.
- **Copy, verbatim from the spec:**
  - Card: `7 of 12 seen` / `Finished 3 Mar` / `Every stop`. Nothing with no ticks.
  - Band: `5 left` and `Pick up where you left off`.
  - Header: `7 of 12 seen · last walked 3 Mar`, button `Pick up where you left off`.
  - Stamp: `Finished 3 Mar · over 2 visits`, tail `3 left` or `1 new stop`, link `Pick up`; `Every stop · 12 Apr · over 3 visits`. Drawn upper case by CSS, in the style of "Day finished".
  - `Earned here: Unfinished Business · Trailhead Silver`, linking to `/achievements`.
  - `Been here · Mar 2026`; `Seen before`; `You've already seen 3 of these places.` with `Mark them seen`; toast `3 marked seen` with `Undo`.
  - Walk: title `Left to see · Lisbon`, count `5 left`, `skipped last time`, `Not now`, `All seen in Lisbon`, `3 left in Porto`.
  - Toasts: `Every stop · {trip title}` and `Trip finished`.
- **Quiet.** No rings, no bars, no new colours. Mono caps (`font-coord`, upper case, tracked) for stamps and meta, as `TripDaySection`'s "Day finished" badge. 44 px touch targets, visible focus. Read `DESIGN.md` and `PRODUCT.md` before any UI step.
- **Solid 2.** Read `node_modules/solid-js/skills/solid-2.0/SKILL.md` before writing Solid code.
  - Props are read, never destructured.
  - `createEffect(compute, apply)` takes two functions.
  - No signal writes in a memo, an effect compute or a component body.
  - Call `flush()` before asserting in tests.
- **Dates.** Every formatter takes `now: Date` and an optional `timeZone`, and formats with the fixed locale `"en-GB"`. Tests pass `"UTC"` and never depend on the machine's zone or locale.
- **bigint and positions.** Keep bigints out of storage and URLs. A device position goes only into the `SuggestStopOrder` request and the city choice: never to `logger`, analytics, toasts, storage or the URL. Nothing in this plan asks for location permission.
- **No new dependencies.** No `useMutation` for the new calls: `MarkSeenStops`, `CompleteTripDay` and `GetTripProgress` are plain async calls or a query.
- **Size.** The leftovers code (`src/lib/liveday/leftovers.ts`, the city switcher, the session logic) is imported only from `src/components/liveday/**`, which is the day-screen chunk. `src/routes/trips/[id].tsx` must not import it. `/trips/[id]` stays at or under 287,752.
- **Tests that mock the switch.** A test file that mocks `~/lib/api/entitlements` without spreading the real module (`LiveDay.test.tsx`, `TodayBand.test.tsx`, `FixChips.test.tsx`) must gain the new exports when the code under test starts importing them.
- **Commands.**
  - First: `vp install`.
  - Per task: `pnpm test <file>` (which is `vp test run <file>`), then `pnpm typecheck`.
  - Before each commit: `pnpm lint`, `pnpm lint:solid` and `pnpm format:check`.
  - Tasks that add UI to a route: `pnpm build && pnpm size`, under Node 24 (the script warns on any other major, and its figures then differ by about 0.5%).
  - Raise a route in `size-budget.json` only deliberately, in the same commit, naming the route in the message.
- **Commits.** Every commit message ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Never use `--no-verify`. Do not push.

### Decisions taken in this plan

The owner's answers (2026-12-17):

- **P1 (owner).** Signed-out visitors cannot read the switch. The share-page stamp and the recap line show to a signed-out visitor whenever the server sent a finish, and follow the switch for a signed-in one (Task 10).
- **P2 (owner).** In decision 8, "unfinished" means the trip has no `finishedAt`. A finished trip with skipped leftovers never takes the Continue band (Task 5).
- **P3 (owner).** The web sends `MarkStopRequest.marked_at`. The tick store keeps the time a tick was made, and a tick sent later carries it (Task 11).
- **P4 (owner).** This plan stamps `/t/[code]` and `/friends/trips/[id]`. `/share/[code]` and `/j/[code]` wait for a separate proto and server change, written down under "Follow-up" at the end. The stamp is one component that takes only `finishedAt`, `everyStop` and `visits`, so those pages adopt it with no rework (Task 10). No task here reads a field that does not exist yet.

Mine:

- The walk waits up to 3 s for `SuggestStopOrder` before it draws, then keeps that order; a later answer is dropped, so the list never reshuffles (my call).
- Every tick sends `marked_at`, not only one kept offline: one code path, and the server already ignores a time in the future or more than 7 days old and uses its own (my call; see Task 11).
- " · over N visits" shows only when `walkVisits >= 2` (my call).
- A date in another year carries the year: `3 Mar 2025` (my call).
- When one call both finishes the trip and makes every stop done, only `Every stop · {trip}` is shown (my call).
- A finish with 0 points drops " · +0 field score" and the Field link (my call; required by the server's always-on change).
- `MarkSeenStops` raises no per-day toast (my call).
- The finish heal (`CompleteTripDay`) runs once per trip per page load, only with the switch on (my call).
- Copy the spec does not give, which iOS must share (my call on each): `Done for now in Lisbon` (the city ends with a stop left for another time), `Nothing left to see` (the walk opened on a trip with no leftovers), `Mark it seen` (the button for one place), `We couldn't mark those places. Nothing was changed.` (a failed bulk mark), and `1 new stop` / `2 new stops`.
- The card line is its own mono line on the `/trips` card and one more meta item on a `/saved` row, since neither has a single "city · days" line today (my call).

## Review Focus

1. **A `?view=left` link that should not open the walk.** The switch is off or still unanswered, the server answers `Unimplemented`, or the reader is not the owner. Expected: no walk and no error; the link behaves as a plain link, and it waits for the switch instead of flashing Overview (Task 7).
2. **The trip is read again while the walk is open.** A tick's refetch, or another tab's edit, lands a new trip. Expected: the list keeps its stops and order; a stop marked done folds instead of vanishing; a stop that left the trip drops out without a crash (Tasks 3 and 7).
3. **Offline, or the order call fails or is slow.** Expected: the walk opens in trip order with no call when offline, ticks are kept on the device, and each is later sent with its stop's real day id, never `left:…` (Task 7).
4. **A finish that pays nothing.** Points off, or a trip finished only from history. Expected: `Trip finished` and `Day 2 finished` with no "+0 field score" (Task 4).
5. **"Mark them seen" when the server marks fewer, or none, of the stops shown.** Expected: the toast counts what the server marked; with none marked there is no toast and the line is read again; Undo reopens exactly the marked stops (Task 9).

---

### Task 1: The contract on the client: trip fields, the tick answer, the switch

**Files:**

- Modify: `src/lib/api/trips.ts` (`TripStop`, `Trip`, `mapTrip`, `tripKeys`)
- Create: `src/lib/api/trips-progress-map.test.ts`
- Modify: `src/lib/api/gamification.ts` (`MarkStopResult`, `useMarkStop`)
- Modify: `src/lib/api/entitlements.ts`, `src/lib/api/entitlements.test.ts`
- Modify: `src/lib/trips/live-day-host.ts` (`planOf`, `withStopMark`), `src/lib/trips/live-day-host.test.ts`

**Interfaces:**

- Produces (`trips.ts`):
  - `TripStop.statusAt?: string` (ISO; absent while open), `TripStop.fromHistory?: boolean` (`true` or absent).
  - `Trip.finishedAt?: string` (ISO), `Trip.walkVisits?: number` (absent when 0).
  - `tripKeys.progress(id: string)` = `["trips", "progress", id] as const`.
- Produces (`gamification.ts`): `MarkStopResult.everyStop: boolean`.
- Produces (`entitlements.ts`):
  - `Entitlements.tripProgress: boolean`
  - `useTripProgress(): () => boolean`, which is `data?.tripProgress === true`.
  - `useTripProgressKnown(): () => boolean`, the same rule as `useFixMyDayKnown`.
  - `noteTripProgressOff(qc: QueryClient, err: unknown): boolean`
- Produces (`live-day-host.ts`): `withStopMark(trip, stopId, mark, at?: string)`, where `at` defaults to `new Date().toISOString()`.

- [ ] **Step 1: Write the failing tests**

`src/lib/api/trips-progress-map.test.ts` (mock `../connect-transport` as `{ transport: {} }`, build the draft with `create(TripDraftSchema, …)` as `trips-tracking-map.test.ts` does):

```ts
const at = timestampFromDate(new Date("2026-03-03T10:00:00Z"));
const draft = create(TripDraftSchema, {
  id: "t1",
  finishedAt: at,
  walkVisits: 2,
  days: [
    {
      id: "d1",
      dayNumber: 1,
      stops: [
        { id: "s1", name: "A", status: TripStopStatus.DONE, statusAt: at, fromHistory: true },
        { id: "s2", name: "B" },
      ],
    },
  ],
});
it("reads the finish, the visits and each stop's tick time", () => {
  const t = mapTrip(draft);
  expect(t.finishedAt).toBe("2026-03-03T10:00:00.000Z");
  expect(t.walkVisits).toBe(2);
  expect(t.days[0].stops[0]).toMatchObject({
    statusAt: "2026-03-03T10:00:00.000Z",
    fromHistory: true,
  });
});
it("leaves them out when the server sent none", () => {
  const t = mapTrip(
    create(TripDraftSchema, {
      id: "t2",
      days: [{ id: "d1", dayNumber: 1, stops: [{ id: "s2", name: "B" }] }],
    }),
  );
  expect(t.finishedAt).toBeUndefined();
  expect(t.walkVisits).toBeUndefined();
  expect(t.days[0].stops[0].statusAt).toBeUndefined();
  expect(t.days[0].stops[0].fromHistory).toBeUndefined();
});
```

`src/lib/api/entitlements.test.ts` (add, beside the fixMyDay cases):

```ts
it("reads tripProgress, false when absent", () => {
  expect(mapEntitlements({ tripProgress: true }).tripProgress).toBe(true);
  expect(mapEntitlements({}).tripProgress).toBe(false);
});
it("Unimplemented flips the cached trip progress switch off, and leaves fixMyDay", () => {
  qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), tripProgress: true, fixMyDay: true });
  expect(noteTripProgressOff(qc, new ConnectError("off", Code.Unimplemented))).toBe(true);
  expect(qc.getQueryData<Entitlements>(entitlementsKey)).toMatchObject({
    tripProgress: false,
    fixMyDay: true,
  });
});
it("any other error leaves the trip progress switch", () => {
  qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), tripProgress: true });
  expect(noteTripProgressOff(qc, new ConnectError("x", Code.Internal))).toBe(false);
  expect(qc.getQueryData<Entitlements>(entitlementsKey)?.tripProgress).toBe(true);
});
```

`src/lib/trips/live-day-host.test.ts` (add):

```ts
it("planOf drops everything a tick changes, so a finishing tick is the same plan", () => {
  const before = tripWith({ stops: [{ id: "s1" }] });
  const after = {
    ...before,
    finishedAt: "2026-03-03T10:00:00.000Z",
    walkVisits: 1,
    days: before.days.map((d) => ({
      ...d,
      completedAt: "2026-03-03T10:00:00.000Z",
      stops: d.stops.map((s) => ({
        ...s,
        mark: "done" as const,
        statusAt: "2026-03-03T10:00:00.000Z",
        fromHistory: true,
      })),
    })),
  };
  expect(planOf(after)).toEqual(planOf(before));
});
it("withStopMark dates a tick and clears a history tick", () => {
  const t = withStopMark(
    tripWith({ stops: [{ id: "s1", fromHistory: true, mark: "done" }] }),
    "s1",
    "done",
    "2026-04-12T09:00:00.000Z",
  );
  expect(t.days[0].stops[0]).toMatchObject({ mark: "done", statusAt: "2026-04-12T09:00:00.000Z" });
  expect(t.days[0].stops[0].fromHistory).toBeUndefined();
});
it("withStopMark reopening clears the tick time", () =>
  expect(
    withStopMark(tripWith({ stops: [{ id: "s1", mark: "done", statusAt: "x" }] }), "s1", "open")
      .days[0].stops[0].statusAt,
  ).toBeUndefined());
```

Use the file's existing trip builder; if it has none that takes stop overrides, add `tripWith` beside its helpers.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/api/trips-progress-map.test.ts src/lib/api/entitlements.test.ts src/lib/trips/live-day-host.test.ts`
Expected: FAIL. The new fields and exports do not exist.

- [ ] **Step 3: Implement**

- **`mapTrip`:** `finishedAt` and `statusAt` through `timestampDate(...).toISOString()` as `savedAt` is; `walkVisits: p.walkVisits || undefined`; `fromHistory: s.fromHistory || undefined`. `toProtoTrip` and `toProtoStop` are untouched: the fields are read only.
- **`useMarkStop`:** return `everyStop: res.everyStop`. In `onSuccess` also invalidate `tripKeys.list()` and `tripKeys.progress(v.tripId)`: the card line and the Continue band read the lists, and a tick changes what `GetTripProgress` answers.
- **`entitlements.ts`:** `tripProgress: Boolean(raw.tripProgress)`; the three functions are the twins of the `fixMyDay` ones.
- **`planOf`:** also set `finishedAt: undefined`, `walkVisits: undefined`, and per stop `statusAt: undefined`, `fromHistory: undefined`.

- [ ] **Step 4: Run the tests and the typecheck**

Run: `pnpm test src/lib/api/trips-progress-map.test.ts src/lib/api/entitlements.test.ts src/lib/trips/live-day-host.test.ts && pnpm typecheck`
Expected: PASS, and no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/api/trips.ts src/lib/api/trips-progress-map.test.ts src/lib/api/gamification.ts src/lib/api/entitlements.ts src/lib/api/entitlements.test.ts src/lib/trips/live-day-host.ts src/lib/trips/live-day-host.test.ts
git commit -m "feat(trip-progress): read the finish fields and the server switch

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Progress counts and copy (`lib/trips/progress.ts`)

**Files:**

- Create: `src/lib/trips/progress.ts`, `src/lib/trips/progress.test.ts`

**Interfaces:**

- Consumes: `Trip.finishedAt`, `Trip.walkVisits`, `TripStop.statusAt`, `TripStop.fromHistory` (Task 1); `StopMark` from `~/lib/api/gamification`; `AchievementSummary` from `~/lib/api/achievements` (type only).
- Produces:

```ts
export type MarkOf = (stopId: string, server: StopMark) => StopMark;
export interface TripProgress {
  total: number;
  seen: number; // done
  open: number;
  skipped: number;
  left: number; // open + skipped
  lastWalkedAt?: string; // latest statusAt among done stops that are not fromHistory
  everyStop: boolean; // finishedAt set, total > 0, seen === total
  everyStopAt?: string; // latest statusAt of any stop, when everyStop
}
type Progressed = Pick<Trip, "days" | "finishedAt" | "walkVisits">;
export function progressOf(trip: Progressed, markOf?: MarkOf): TripProgress;
export function stampDate(iso: string, now: Date, timeZone?: string): string; // "3 Mar", "3 Mar 2025"
export function cardProgressLine(
  trip: Progressed,
  now: Date,
  timeZone?: string,
): string | undefined;
export function progressLine(p: TripProgress, now: Date, timeZone?: string): string | undefined;
export interface TripStamp {
  text: string;
  tail?: string;
}
/** The stamp's words from the three facts alone, for a page that holds no trip. */
export function stampText(
  i: { finishedAt?: string; everyStop?: boolean; everyStopAt?: string; visits?: number },
  now: Date,
  timeZone?: string,
): string | undefined;
export function stampOf(
  trip: Progressed,
  p: TripProgress,
  now: Date,
  timeZone?: string,
): TripStamp | undefined;
export function beenHereLabel(iso: string | undefined, timeZone?: string): string; // "Been here · Mar 2026", "Been here"
export function earnedLine(
  earned: readonly Pick<AchievementSummary, "title" | "kind" | "tier">[],
): string | undefined;
export function finishOnLine(
  card: { finishedOn: string; visits: number; everyStop: boolean },
  now: Date,
): string | undefined;
export function unstampedDays(trip: Progressed): { dayId: string; stopsDone: number }[];
export function dayIdOfStop(trip: Pick<Trip, "days">, stopId: string): string | undefined;
export const pickUpHref = (tripId: string): string => `/trips/${tripId}?view=left`;
```

- [ ] **Step 1: Write the failing tests**

Build trips with a local `trip(marks, extra)` helper that makes one day per inner array, for example `trip([["done", "done"], ["open", "skipped"]])`, with stop ids `s1…`, and `statusAt` taken from an optional map.

```ts
const now = new Date("2026-12-17T12:00:00Z");
const UTC = "UTC";

describe("progressOf", () => {
  it("counts done as seen and skipped as left", () =>
    expect(
      progressOf(
        trip([
          ["done", "done"],
          ["open", "skipped"],
        ]),
      ),
    ).toMatchObject({ total: 4, seen: 2, open: 1, skipped: 1, left: 2, everyStop: false }));
  it("a travel day with no stops adds nothing", () =>
    expect(progressOf(trip([["done"], []])).total).toBe(1));
  it("reads unsent ticks through markOf", () =>
    expect(progressOf(trip([["open", "open"]]), (id, s) => (id === "s1" ? "done" : s)).seen).toBe(
      1,
    ));
  it("last walked ignores history ticks", () =>
    expect(
      progressOf(
        trip([["done", "done"]], {
          statusAt: { s1: "2026-03-03T10:00:00Z", s2: "2026-05-01T10:00:00Z" },
          fromHistory: ["s2"],
        }),
      ).lastWalkedAt,
    ).toBe("2026-03-03T10:00:00Z"));
  it("every stop needs the finish and every stop done", () => {
    expect(progressOf(trip([["done"]], { finishedAt: "2026-04-12T10:00:00Z" })).everyStop).toBe(
      true,
    );
    expect(progressOf(trip([["done"]])).everyStop).toBe(false);
    expect(
      progressOf(trip([["done", "skipped"]], { finishedAt: "2026-04-12T10:00:00Z" })).everyStop,
    ).toBe(false);
    expect(progressOf(trip([[]], { finishedAt: "2026-04-12T10:00:00Z" })).everyStop).toBe(false);
  });
});

describe("stampDate", () => {
  it("this year has no year", () =>
    expect(stampDate("2026-03-03T10:00:00Z", now, UTC)).toBe("3 Mar"));
  it("another year carries it", () =>
    expect(stampDate("2025-03-03T10:00:00Z", now, UTC)).toBe("3 Mar 2025"));
  it("reads the date in the zone given", () =>
    expect(stampDate("2026-03-03T23:30:00Z", now, "Asia/Tokyo")).toBe("4 Mar"));
});

describe("cardProgressLine", () => {
  it("nothing with no ticks", () =>
    expect(cardProgressLine(trip([["open", "open"]]), now, UTC)).toBeUndefined());
  it("nothing with only skips", () =>
    expect(cardProgressLine(trip([["skipped"]]), now, UTC)).toBeUndefined());
  it("counts while under way", () =>
    expect(cardProgressLine(trip([["done", "open", "skipped"]]), now, UTC)).toBe("1 of 3 seen"));
  it("the finish wins over the count", () =>
    expect(
      cardProgressLine(
        trip([["done", "skipped"]], { finishedAt: "2026-03-03T10:00:00Z" }),
        now,
        UTC,
      ),
    ).toBe("Finished 3 Mar"));
  it("every stop", () =>
    expect(
      cardProgressLine(trip([["done"]], { finishedAt: "2026-03-03T10:00:00Z" }), now, UTC),
    ).toBe("Every stop"));
});

describe("progressLine", () => {
  it("nothing with no ticks", () =>
    expect(progressLine(progressOf(trip([["open"]])), now, UTC)).toBeUndefined());
  it("count and last walk", () =>
    expect(
      progressLine(
        progressOf(trip([["done", "open"]], { statusAt: { s1: "2026-03-03T10:00:00Z" } })),
        now,
        UTC,
      ),
    ).toBe("1 of 2 seen · last walked 3 Mar"));
  it("only history ticks have no last walk", () =>
    expect(
      progressLine(progressOf(trip([["done", "open"]], { fromHistory: ["s1"] })), now, UTC),
    ).toBe("1 of 2 seen"));
});

describe("stampOf", () => {
  const fin = { finishedAt: "2026-03-03T10:00:00Z" };
  const stamp = (t: ReturnType<typeof trip>) => stampOf(t, progressOf(t), now, UTC);
  it("nothing until finished", () => expect(stamp(trip([["done"]]))).toBeUndefined());
  it("finished with skips left", () =>
    expect(
      stamp(trip([["done", "skipped", "skipped", "skipped"]], { ...fin, walkVisits: 2 })),
    ).toEqual({ text: "Finished 3 Mar · over 2 visits", tail: "3 left" }));
  it("one visit is not said", () =>
    expect(stamp(trip([["done", "skipped"]], { ...fin, walkVisits: 1 }))?.text).toBe(
      "Finished 3 Mar",
    ));
  it("an open stop on a finished trip is a new stop", () =>
    expect(stamp(trip([["done", "open", "skipped"]], fin))?.tail).toBe("1 new stop"));
  it("two are plural", () =>
    expect(stamp(trip([["done", "open", "open"]], fin))?.tail).toBe("2 new stops"));
  it("every stop is dated by its last tick", () =>
    expect(
      stamp(
        trip([["done", "done"]], {
          ...fin,
          walkVisits: 3,
          statusAt: { s1: "2026-03-03T10:00:00Z", s2: "2026-04-12T10:00:00Z" },
        }),
      ),
    ).toEqual({ text: "Every stop · 12 Apr · over 3 visits" }));
  it("every stop with no tick time falls back to the finish date", () =>
    expect(stamp(trip([["done"]], fin))?.text).toBe("Every stop · 3 Mar"));
  it("stampText needs only the finish, every stop and the visits", () => {
    expect(stampText({ finishedAt: "2026-03-03T10:00:00Z", visits: 2 }, now, UTC)).toBe(
      "Finished 3 Mar · over 2 visits",
    );
    expect(stampText({ finishedAt: "2026-03-03T10:00:00Z", everyStop: true }, now, UTC)).toBe(
      "Every stop · 3 Mar",
    );
    expect(stampText({ everyStop: true, visits: 3 }, now, UTC)).toBeUndefined();
  });
  it("stampOf says what stampText says", () => {
    const t = trip([["done", "skipped"]], { ...fin, walkVisits: 2 });
    expect(stamp(t)?.text).toBe(stampText({ finishedAt: fin.finishedAt, visits: 2 }, now, UTC));
  });
});

describe("small copy", () => {
  it("been here names the month", () =>
    expect(beenHereLabel("2026-03-14T10:00:00Z", UTC)).toBe("Been here · Mar 2026"));
  it("been here without a date", () => expect(beenHereLabel(undefined)).toBe("Been here"));
  it("earned line names a track's tier", () =>
    expect(
      earnedLine([
        { title: "Unfinished Business", kind: "moment", tier: "none" },
        { title: "Trailhead", kind: "track", tier: "silver" },
      ]),
    ).toBe("Earned here: Unfinished Business · Trailhead Silver"));
  it("nothing earned, nothing said", () => expect(earnedLine([])).toBeUndefined());
  it("recap line", () => {
    expect(finishOnLine({ finishedOn: "2026-03-03", visits: 2, everyStop: false }, now)).toBe(
      "Finished 3 Mar · over 2 visits",
    );
    expect(finishOnLine({ finishedOn: "2026-03-03", visits: 1, everyStop: true }, now)).toBe(
      "Every stop · 3 Mar",
    );
    expect(finishOnLine({ finishedOn: "", visits: 0, everyStop: false }, now)).toBeUndefined();
  });
});

describe("unstampedDays", () => {
  it("nothing left to tick and no finish: every day with stops and no stamp", () =>
    expect(unstampedDays(trip([["done", "skipped"], ["done"]], { completedAt: ["d2"] }))).toEqual([
      { dayId: "d1", stopsDone: 1 },
    ]));
  it("none while a stop is open", () =>
    expect(unstampedDays(trip([["done", "open"]]))).toEqual([]));
  it("none once finished", () =>
    expect(unstampedDays(trip([["done"]], { finishedAt: "2026-03-03T10:00:00Z" }))).toEqual([]));
  it("none on a trip with no stops", () => expect(unstampedDays(trip([[]]))).toEqual([]));
});

it("dayIdOfStop finds the stop's own day", () => {
  expect(dayIdOfStop(trip([["open"], ["open"]]), "s2")).toBe("d2");
  expect(dayIdOfStop(trip([["open"]]), "nope")).toBeUndefined();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/trips/progress.test.ts`
Expected: FAIL: cannot resolve `./progress`.

- [ ] **Step 3: Implement `src/lib/trips/progress.ts`**

- No Solid, no DOM, no proto import. `stampDate` uses `Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone })` and adds the year when it differs from `now`'s year in the same zone.
- `finishOnLine` reads `finishedOn` as a plain `YYYY-MM-DD` by its parts (format it as UTC noon), so no zone can move it a day.
- `stampOf` builds its `text` with `stampText`, passing `everyStop` and `everyStopAt` from the progress and `visits` from `walkVisits`; it adds only the tail.
- `stampOf` tail: `open > 0` gives `"{open} new stop(s)"`, else `skipped > 0` gives `"{skipped} left"`, else none.
- `earnedLine` writes a track's tier as a capitalised word after its title (`Trailhead Silver`), not `achievementLabel`'s `Trailhead · Silver`, because `·` separates the achievements here.
- `unstampedDays` reads the server's marks (`s.mark ?? "open"`), never unsent ticks.

- [ ] **Step 4: Run the tests and the typecheck**

Run: `pnpm test src/lib/trips/progress.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/trips/progress.ts src/lib/trips/progress.test.ts
git commit -m "feat(trip-progress): progress counts, the card line and the stamp copy

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: The leftovers day model (`lib/liveday/leftovers.ts`)

**Files:**

- Create: `src/lib/liveday/leftovers.ts`, `src/lib/liveday/leftovers.test.ts`
- Modify: `src/lib/liveday/day-model.ts` (export `cityOf`)
- Modify: `src/lib/liveday/types.ts` (`LiveStop.comeBack?: boolean`)

**Interfaces:**

- Consumes: `liveDayOf`, `cityOf`, `DayModelOptions` (`day-model.ts`); `normalizeName` (`@/lib/itinerary/trip-view`); `distanceKm` (`@/lib/itinerary/geo`); `OrderRequest`, `OrderAnswer`, `MAX_ORDER_POINTS` (`stop-order.ts`); `dayIdOfStop` (Task 2).
- Produces:

```ts
export const LEFT_CITY_RADIUS_KM = 30;
export const leftDayId = (cityKey: string): string => `left:${cityKey}`;
export interface LeftoverStop {
  id: string;
  dayId: string;
  cityKey: string;
  cityName: string;
  skipped: boolean;
  position?: Coord;
}
export interface LeftoverCity {
  key: string;
  name: string;
  count: number;
}
/** Open and skipped stops, in trip order: day number, then order index. */
export function leftoverStops(trip: Trip): LeftoverStop[];
/** Cities that still have leftovers, in trip order. */
export function leftoverCities(left: readonly LeftoverStop[]): LeftoverCity[];
export function chooseLeftoverCity(
  left: readonly LeftoverStop[],
  opts?: { asked?: string; fix?: Coord },
): string | undefined;
export function comeBackIds(left: readonly LeftoverStop[], cityKey: string): Set<string>;
export interface LeftoverOrderPlan {
  request?: OrderRequest;
  tripOrder: string[];
}
export function leftoverOrderPlan(
  left: readonly LeftoverStop[],
  cityKey: string,
  origin?: Coord,
): LeftoverOrderPlan;
export function leftoverOrder(plan: LeftoverOrderPlan, answer?: OrderAnswer): string[];
/** `cityKey` is undefined when the trip had nothing left as the walk opened. */
export interface LeftoverSession {
  tripId: string;
  cityKey: string | undefined;
  order: readonly string[];
  comeBack: ReadonlySet<string>;
}
export function leftoversDayOf(
  trip: Trip,
  session: { cityKey: string; order: readonly string[] },
  opts?: DayModelOptions,
): LiveDay | undefined;
export function leftoverStatus(shown: StopStatus, comeBack: boolean, notNow: boolean): StopStatus;
export function leftoverEnd(i: {
  cityName: string;
  statuses: readonly StopStatus[];
  others: readonly LeftoverCity[];
}): { title: string; next?: LeftoverCity } | undefined;
```

- [ ] **Step 1: Write the failing tests**

Fixture: a two-city trip. Day 1 Lisbon (`a` open at 38.72,-9.14; `b` done; `c` skipped at 38.71,-9.13), day 2 Porto (`d` open at 41.15,-8.61; `e` skipped with no position), day 3 Lisbon (`f` open at 38.70,-9.20). `trip.cityName` is `"Lisbon"`; day 2 has `cityName: "Porto"`.

```ts
describe("leftoverStops", () => {
  it("takes open and skipped, in trip order, with each stop's own day", () =>
    expect(leftoverStops(t).map((s) => [s.id, s.dayId, s.cityKey, s.skipped])).toEqual([
      ["a", "d1", "lisbon", false],
      ["c", "d1", "lisbon", true],
      ["d", "d2", "porto", false],
      ["e", "d2", "porto", true],
      ["f", "d3", "lisbon", false],
    ]));
  it("orders a day by orderIndex, not array position", () => {
    const shuffled = { ...t, days: t.days.map((d) => ({ ...d, stops: [...d.stops].reverse() })) };
    expect(leftoverStops(shuffled).map((s) => s.id)).toEqual(["a", "c", "d", "e", "f"]);
  });
});
it("cities keep trip order and count their leftovers", () =>
  expect(leftoverCities(leftoverStops(t))).toEqual([
    { key: "lisbon", name: "Lisbon", count: 3 },
    { key: "porto", name: "Porto", count: 2 },
  ]));

describe("chooseLeftoverCity", () => {
  const left = leftoverStops(t);
  it("first city in trip order with no fix", () => expect(chooseLeftoverCity(left)).toBe("lisbon"));
  it("the nearest leftover's city when the fix is within 30 km", () =>
    expect(chooseLeftoverCity(left, { fix: { latitude: 41.16, longitude: -8.6 } })).toBe("porto"));
  it("a fix more than 30 km from every leftover changes nothing", () =>
    expect(chooseLeftoverCity(left, { fix: { latitude: 40.2, longitude: -8.4 } })).toBe("lisbon"));
  it("an asked city with leftovers wins over the fix", () =>
    expect(
      chooseLeftoverCity(left, { asked: "lisbon", fix: { latitude: 41.16, longitude: -8.6 } }),
    ).toBe("lisbon"));
  it("an asked city with none left is ignored", () =>
    expect(chooseLeftoverCity(left, { asked: "faro" })).toBe("lisbon"));
  it("nothing left, no city", () => expect(chooseLeftoverCity([])).toBeUndefined());
});

it("the come-back set is the city's skipped stops", () =>
  expect([...comeBackIds(leftoverStops(t), "lisbon")]).toEqual(["c"]));

describe("leftoverOrderPlan and leftoverOrder", () => {
  const left = leftoverStops(t);
  it("asks for the city's placed stops, none fixed, from the origin", () => {
    const plan = leftoverOrderPlan(left, "lisbon", { latitude: 38.7, longitude: -9.1 });
    expect(plan.tripOrder).toEqual(["a", "c", "f"]);
    expect(plan.request?.points.map((p) => [p.id, p.fixed])).toEqual([
      ["a", false],
      ["c", false],
      ["f", false],
    ]);
    expect(plan.request?.origin).toEqual({ latitude: 38.7, longitude: -9.1 });
  });
  it("one placed stop asks nothing", () =>
    expect(leftoverOrderPlan(left, "porto").request).toBeUndefined());
  it("more than 25 sends the 25 nearest the origin", () => {
    const many = Array.from({ length: 30 }, (_, i): LeftoverStop => ({
      id: `s${i}`,
      dayId: "d1",
      cityKey: "x",
      cityName: "X",
      skipped: false,
      position: { latitude: 38 + i * 0.01, longitude: -9 },
    }));
    const plan = leftoverOrderPlan(many, "x", { latitude: 38.3, longitude: -9 });
    expect(plan.request?.points).toHaveLength(25);
    expect(plan.request?.points.some((p) => p.id === "s0")).toBe(false);
    expect(plan.tripOrder).toHaveLength(30);
  });
  it("the answer leads and the rest follow in trip order", () => {
    const plan = leftoverOrderPlan(left, "lisbon");
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 }),
    ).toEqual(["f", "a", "c"]);
  });
  it("no answer, or one that is not the same stops, is trip order", () => {
    const plan = leftoverOrderPlan(left, "lisbon");
    expect(leftoverOrder(plan)).toEqual(["a", "c", "f"]);
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a"], beforeMeters: 0, afterMeters: 0 }),
    ).toEqual(["a", "c", "f"]);
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a", "zz"], beforeMeters: 0, afterMeters: 0 }),
    ).toEqual(["a", "c", "f"]);
  });
  it("an unplaced stop follows the ordered ones", () => {
    const plan = leftoverOrderPlan(left, "porto");
    expect(leftoverOrder(plan)).toEqual(["d", "e"]);
  });
});

describe("leftoversDayOf", () => {
  it("is a day of the session's stops, in its order, under the left: id", () => {
    const day = leftoversDayOf(t, { cityKey: "lisbon", order: ["f", "a", "c"] });
    expect(day).toMatchObject({ tripId: t.id, dayId: "left:lisbon", city: "Lisbon" });
    expect(day?.stops.map((s) => [s.id, s.status])).toEqual([
      ["f", "open"],
      ["a", "open"],
      ["c", "skipped"],
    ]);
  });
  it("keeps a stop that was ticked done since the walk opened", () => {
    const later = withStopMark(t, "a", "done");
    expect(
      leftoversDayOf(later, { cityKey: "lisbon", order: ["f", "a", "c"] })?.stops.map(
        (s) => s.status,
      ),
    ).toEqual(["open", "done", "skipped"]);
  });
  it("drops a stop that left the trip, without failing", () => {
    const edited = {
      ...t,
      days: t.days.map((d) => ({ ...d, stops: d.stops.filter((s) => s.id !== "a") })),
    };
    expect(
      leftoversDayOf(edited, { cityKey: "lisbon", order: ["f", "a", "c"] })?.stops.map((s) => s.id),
    ).toEqual(["f", "c"]);
  });
  it("carries the stay in that city as the hotel", () => {
    const stayed = {
      ...t,
      stays: [{ cityName: "Lisbon", name: "Casa", latitude: 38.71, longitude: -9.14 }],
    } as Trip;
    expect(leftoversDayOf(stayed, { cityKey: "lisbon", order: ["a"] })?.hotel?.name).toBe("Casa");
    expect(leftoversDayOf(stayed, { cityKey: "porto", order: ["d"] })?.hotel).toBeUndefined();
  });
});

describe("leftoverStatus", () => {
  it("a come-back stop shows open", () =>
    expect(leftoverStatus("skipped", true, false)).toBe("open"));
  it("until Not now folds it", () => expect(leftoverStatus("skipped", true, true)).toBe("skipped"));
  it("done stays done", () => expect(leftoverStatus("done", true, false)).toBe("done"));
  it("a stop skipped in this walk stays skipped", () =>
    expect(leftoverStatus("skipped", false, false)).toBe("skipped"));
});

describe("leftoverEnd", () => {
  it("nothing while a stop is open", () =>
    expect(
      leftoverEnd({ cityName: "Lisbon", statuses: ["open", "done"], others: [] }),
    ).toBeUndefined());
  it("all seen, and the next city", () =>
    expect(
      leftoverEnd({
        cityName: "Lisbon",
        statuses: ["done", "done"],
        others: [{ key: "porto", name: "Porto", count: 3 }],
      }),
    ).toEqual({ title: "All seen in Lisbon", next: { key: "porto", name: "Porto", count: 3 } }));
  it("some left for another time", () =>
    expect(leftoverEnd({ cityName: "Lisbon", statuses: ["done", "skipped"], others: [] })).toEqual({
      title: "Done for now in Lisbon",
    }));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/liveday/leftovers.test.ts`
Expected: FAIL: cannot resolve `./leftovers`.

- [ ] **Step 3: Implement `src/lib/liveday/leftovers.ts`**

- A stop's city is its day's: `cityOf(trip, day)`, keyed with `normalizeName`. A day with no city name uses `trip.title` as the name and `""` as the key; `""` is a real key, never "no city".
- `leftoversDayOf` takes each stop from `liveDayOf(trip, itsDayId, opts)` so `doubtful`, `locked` and `timed` are worked out once, by the same rule. The hotel is the `hotel` of any `liveDayOf` in that city.
- `leftoverOrderPlan`: points are the city's placed leftovers in trip order, `fixed: false`. Over `MAX_ORDER_POINTS`, keep the 25 nearest `origin` by `distanceKm`; with no origin, the first 25 in trip order. Fewer than two placed stops: no request.
- `leftoverOrder` accepts an answer only when its ids are exactly the request's ids, then appends the ids not in the request in trip order.
- `others` passed to `leftoverEnd` is the caller's business; the function only picks the first.

- [ ] **Step 4: Run the tests and the typecheck**

Run: `pnpm test src/lib/liveday/leftovers.test.ts src/lib/liveday/day-model.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/liveday/leftovers.ts src/lib/liveday/leftovers.test.ts src/lib/liveday/day-model.ts src/lib/liveday/types.ts
git commit -m "feat(trip-progress): the leftovers day model, city choice and order

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: The progress API and the finish toasts

**Files:**

- Create: `src/lib/api/trip-progress.ts`, `src/lib/api/trip-progress.test.ts`
- Modify: `src/lib/trips/mark-toast.ts`
- Create: `src/lib/trips/mark-toast.test.ts`
- Create: `src/lib/trips/finish-heal.ts`, `src/lib/trips/finish-heal.test.ts`
- Modify: `src/routes/trips/[id].tsx:463-482` (`dayApi.markStop`), `src/routes/itinerary/index.tsx:779-797` (its `markStop`)

**Interfaces:**

- Consumes: `tripKeys.progress`, `noteTripProgressOff`, `useTripProgress`, `MarkStopResult.everyStop` (Task 1); `unstampedDays` (Task 2); `mapSummary`, `mapAchievement` (`~/lib/api/achievements`).
- Produces (`trip-progress.ts`):

```ts
export interface SeenBefore { stopId: string; visitedAt?: string }
export interface TripProgressExtras { seenBefore: SeenBefore[]; earned: AchievementSummary[] }
export interface MarkSeenResult { markedStopIds: string[]; daysFinished: number; tripFinished: boolean; everyStop: boolean; unlocked: Achievement[] }
export interface CompleteDayResult { tripCompleted: boolean; points: number; unlocked: Achievement[] }
export const markSeenRequest: (i: { tripId: string; stopIds: string[] }) => MarkSeenStopsRequest;
export const completeDayRequest: (i: { tripId: string; dayId: string; stopsDone: number }) => CompleteTripDayRequest;
export const tripProgressApi: {
  get(tripId: string): Promise<TripProgressExtras>;
  markSeen(i: { tripId: string; stopIds: string[] }): Promise<MarkSeenResult>;
  completeDay(i: { tripId: string; dayId: string; stopsDone: number }): Promise<CompleteDayResult>;
};
/** Owner only. `enabled` is the caller's "switch on and mine". */
export function useTripProgressExtras(tripId: () => string | undefined, enabled: () => boolean);
```

- Produces (`mark-toast.ts`):

```ts
export function toastForMark(
  res: { tripFinished: boolean; dayFinished: boolean; points: number; everyStop?: boolean },
  at: {
    tripId: string;
    dayId: string;
    dayNumber: number;
    tripTitle?: string;
    progressOn?: boolean;
  },
): void;
export function toastForFinish(
  res: { tripFinished: boolean; everyStop: boolean; points?: number },
  at: { tripId: string; tripTitle: string; progressOn: boolean },
): void;
```

- Produces (`finish-heal.ts`):

```ts
export interface FinishHealDeps {
  completeDay(i: {
    tripId: string;
    dayId: string;
    stopsDone: number;
  }): Promise<{ tripCompleted: boolean; points: number }>;
  onFinished(trip: Trip, points: number): void;
  /** Read the trip again: a day, and maybe the trip, is stamped now. */
  reread(tripId: string): void;
}
/** Returns `heal(trip)`. Each trip id is healed at most once for the life of the returned function. */
export function createFinishHeal(deps: FinishHealDeps): (trip: Trip) => Promise<void>;
```

- [ ] **Step 1: Write the failing tests**

`src/lib/api/trip-progress.test.ts` (mock `../connect-transport` as `{ transport: {} }`):

```ts
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
it("MarkSeenStops carries the ids shown and the device zone", () =>
  expect(markSeenRequest({ tripId: "t1", stopIds: ["s1", "s2"] })).toMatchObject({
    tripId: "t1",
    stopIds: ["s1", "s2"],
    timezone: zone,
  }));
it("CompleteTripDay carries the day, its done count and the device zone", () =>
  expect(completeDayRequest({ tripId: "t1", dayId: "d1", stopsDone: 3 })).toMatchObject({
    tripId: "t1",
    dayId: "d1",
    stopsDone: 3,
    timezone: zone,
  }));
```

`src/lib/trips/mark-toast.test.ts` (clear with `dismissToast` in `afterEach`; read `toasts`):

```ts
const at = {
  tripId: "t1",
  dayId: "d2",
  dayNumber: 2,
  tripTitle: "Lisbon in spring",
  progressOn: true,
};
it("a paid trip finish names the points", () => {
  toastForMark({ tripFinished: true, dayFinished: true, points: 40 }, at);
  expect(toasts[0]).toMatchObject({
    id: "field-trip-t1",
    title: "Trip finished · +40 field score",
    action: { label: "Field", href: "/field" },
  });
});
it("a finish that pays nothing says only that", () => {
  toastForMark({ tripFinished: true, dayFinished: true, points: 0 }, at);
  expect(toasts[0].title).toBe("Trip finished");
  expect(toasts[0].action).toBeUndefined();
});
it("a day that pays nothing says only that", () => {
  toastForMark({ tripFinished: false, dayFinished: true, points: 0 }, at);
  expect(toasts[0].title).toBe("Day 2 finished");
});
it("every stop names the trip, and is the only toast", () => {
  toastForMark({ tripFinished: true, dayFinished: true, points: 40, everyStop: true }, at);
  expect(toasts.map((t) => t.title)).toEqual(["Every stop · Lisbon in spring"]);
  expect(toasts[0].id).toBe("trip-every-t1");
});
it("every stop is not said with the switch off", () => {
  toastForMark(
    { tripFinished: false, dayFinished: false, points: 0, everyStop: true },
    { ...at, progressOn: false },
  );
  expect(toasts).toHaveLength(0);
});
it("a tick that finishes nothing raises nothing", () => {
  toastForMark({ tripFinished: false, dayFinished: false, points: 8, everyStop: false }, at);
  expect(toasts).toHaveLength(0);
});
it("toastForFinish: a bulk mark's finish", () => {
  toastForFinish(
    { tripFinished: true, everyStop: false },
    { tripId: "t1", tripTitle: "Lisbon in spring", progressOn: true },
  );
  expect(toasts[0].title).toBe("Trip finished");
});
```

`src/lib/trips/finish-heal.test.ts`:

```ts
const done = tripOf([["done", "skipped"], ["done"]]); // no finishedAt, no completedAt
it("asks for each unstamped day, in order, with its done count", async () => {
  const calls: unknown[] = [];
  const heal = createFinishHeal({
    completeDay: async (i) => (calls.push(i), { tripCompleted: false, points: 0 }),
    onFinished: vi.fn(),
    reread: vi.fn(),
  });
  await heal(done);
  expect(calls).toEqual([
    { tripId: "t1", dayId: "d1", stopsDone: 1 },
    { tripId: "t1", dayId: "d2", stopsDone: 1 },
  ]);
});
it("says the trip finished once, and reads it again", async () => {
  const onFinished = vi.fn();
  const reread = vi.fn();
  const heal = createFinishHeal({
    completeDay: async (i) => ({ tripCompleted: i.dayId === "d2", points: 0 }),
    onFinished,
    reread,
  });
  await heal(done);
  expect(onFinished).toHaveBeenCalledTimes(1);
  expect(reread).toHaveBeenCalledWith("t1");
});
it("never asks twice for one trip, even when the finish is still absent", async () => {
  const completeDay = vi.fn(async () => ({ tripCompleted: false, points: 0 }));
  const heal = createFinishHeal({ completeDay, onFinished: vi.fn(), reread: vi.fn() });
  await heal(done);
  await heal(done);
  expect(completeDay).toHaveBeenCalledTimes(2);
});
it("asks nothing while a stop is open, and that trip can still heal later", async () => {
  const completeDay = vi.fn(async () => ({ tripCompleted: false, points: 0 }));
  const heal = createFinishHeal({ completeDay, onFinished: vi.fn(), reread: vi.fn() });
  await heal(tripOf([["done", "open"]]));
  expect(completeDay).not.toHaveBeenCalled();
  await heal(tripOf([["done", "done"]]));
  expect(completeDay).toHaveBeenCalledTimes(1);
});
it("a failed call stops there and is not retried", async () => {
  const completeDay = vi.fn(async () => {
    throw new Error("down");
  });
  const heal = createFinishHeal({ completeDay, onFinished: vi.fn(), reread: vi.fn() });
  await heal(done);
  await heal(done);
  expect(completeDay).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/api/trip-progress.test.ts src/lib/trips/mark-toast.test.ts src/lib/trips/finish-heal.test.ts`
Expected: FAIL. The modules and exports do not exist.

- [ ] **Step 3: Implement**

- **`trip-progress.ts`:** `createClient(GamificationService, transport)`. `timezone` is `Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"`, as `gamification.ts` does. `get` maps `seenBefore` (`visitedAt` to ISO) and `earned` with `mapSummary`. `markSeen` and `completeDay` pass `{ signal: AbortSignal.timeout(30_000) }`.
- **`useTripProgressExtras`:** `useAppQuery` with `queryKey: tripKeys.progress(id)`, `enabled: enabled() && !!id`, `staleTime: 60_000`, `retry: false`. Its `queryFn` catches, calls `noteTripProgressOff(queryClient, err)` and rethrows, so `Unimplemented` turns the switch off and with it `enabled`.
- **`mark-toast.ts`:** order is every stop (only with `progressOn` and a `tripTitle`), then trip, then day. The points suffix and the Field action appear only when `points > 0`. `toastForFinish` is the trip half of the same rule.
- **`finish-heal.ts`:** a `Set` of trip ids, added to before the first call. Days come from `unstampedDays(trip)`; a trip with none is not added to the set. Calls run one after another; a rejection is logged with `logger.warn` (no position, no request object) and ends the run.
- **Callers:** both `markStop` hosts pass `tripTitle: trip.title` and `progressOn: tripProgressOn()` (from `useTripProgress()`), and `res` already carries `everyStop`. `apply-trip-edit.ts` is unchanged: its `view.finish` has no `everyStop`.

- [ ] **Step 4: Run the tests and the typecheck**

Run: `pnpm test src/lib/api/trip-progress.test.ts src/lib/trips/mark-toast.test.ts src/lib/trips/finish-heal.test.ts src/lib/trips/apply-trip-edit.test.ts && pnpm typecheck`
Expected: PASS. `apply-trip-edit.test.ts` still passes: a paid finish keeps its old title.

- [ ] **Step 5: Commit**

```bash
git add src/lib/api/trip-progress.ts src/lib/api/trip-progress.test.ts src/lib/trips/mark-toast.ts src/lib/trips/mark-toast.test.ts src/lib/trips/finish-heal.ts src/lib/trips/finish-heal.test.ts "src/routes/trips/[id].tsx" src/routes/itinerary/index.tsx
git commit -m "feat(trip-progress): the progress calls, the finish heal and once-only finish toasts

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: The card line and the Continue band

**Files:**

- Modify: `src/routes/trips/index.tsx` (`CardBody`, and where it is called), `src/routes/trips/index.test.tsx`
- Modify: `src/lib/saved/types.ts` (`SavedItineraryItem.progress?: string`), `src/lib/saved/older-saves.ts` (`tripsToSaved`, `composeTripRows`), `src/lib/saved/older-saves.test.ts`, `src/lib/saved/use-saved-items.ts:75`, `src/components/saved/SavedRow.tsx:54-56`
- Modify: `src/lib/dashboard/next-trip.ts`, `src/lib/dashboard/next-trip.test.ts`
- Modify: `src/components/features/Dashboard/NextTripBand.tsx`, `src/components/features/Dashboard/LoggedInDashboard.tsx:37`
- Create: `src/components/features/Dashboard/NextTripBand.test.tsx`

**Interfaces:**

- Consumes: `cardProgressLine`, `progressOf`, `pickUpHref` (Task 2); `useTripProgress` (Task 1).
- Produces:
  - `tripsToSaved(trips: Trip[], opts?: { progress?: boolean; now?: Date }): SavedItineraryItem[]`
  - `composeTripRows(kept, hidden, offline, bookmarks, drafts?, opts?: { progress?: boolean; now?: Date })`
  - `NextTrip.kind: "upcoming" | "pick-up" | "latest-kept" | "latest-updated"`
  - `pickNextTrip(trips: Trip[], now: Date, tracking: TripTracking, opts?: { progress?: boolean }): NextTrip | undefined`
  - `lastTickedMs(trip: Pick<Trip, "days">): number` (latest `statusAt` among done stops; 0 when none)

- [ ] **Step 1: Write the failing tests**

`src/lib/dashboard/next-trip.test.ts` (add; the file's `makeTrip({ id, days, ...rest })` already takes whole days. Add `const day = (stops: Partial<TripStop>[]): TripDay => ({ id: "d1", dayNumber: 1, stops: stops.map((s, i) => ({ id: `s${i}`, poiId: "", name: `S${i}`, notes: "", orderIndex: i, ...s })) })`):

```ts
describe("pick up (decision 8)", () => {
  const ticked = (id: string, at: string, extra = {}) =>
    makeTrip({
      id,
      savedAt: "2026-01-01T00:00:00Z",
      days: [day([{ mark: "done", statusAt: at }, { mark: "open" }])],
      ...extra,
    });
  it("an upcoming trip still wins", () => {
    const ahead = makeTrip({ id: "ahead", dates: ["2026-09-20"] });
    expect(
      pickNextTrip([ticked("old", "2026-03-03T10:00:00Z"), ahead], now, "new", { progress: true })
        ?.kind,
    ).toBe("upcoming");
  });
  it("with nothing upcoming, the most recently ticked unfinished trip", () => {
    const got = pickNextTrip(
      [ticked("a", "2026-03-03T10:00:00Z"), ticked("b", "2026-05-01T10:00:00Z")],
      now,
      "new",
      { progress: true },
    );
    expect(got).toMatchObject({ kind: "pick-up", trip: { id: "b" } });
  });
  it("a finished trip never takes the band, even with skips left", () => {
    const fin = makeTrip({
      id: "fin",
      savedAt: "2026-01-01T00:00:00Z",
      finishedAt: "2026-06-01T10:00:00Z",
      days: [day([{ mark: "done", statusAt: "2026-06-01T10:00:00Z" }, { mark: "skipped" }])],
    });
    expect(pickNextTrip([fin], now, "new", { progress: true })?.kind).toBe("latest-kept");
  });
  it("a trip with no ticks, or nothing left, is not picked up", () => {
    const none = makeTrip({
      id: "none",
      savedAt: "2026-01-01T00:00:00Z",
      days: [day([{ mark: "open" }])],
    });
    expect(pickNextTrip([none], now, "new", { progress: true })?.kind).toBe("latest-kept");
  });
  it("someone else's trip and a draft are not picked up", () => {
    const theirs = ticked("theirs", "2026-05-01T10:00:00Z", { owner: { id: "u2" } as never });
    const draft = ticked("draft", "2026-05-01T10:00:00Z", { savedAt: undefined });
    expect(pickNextTrip([theirs, draft], now, "new", { progress: true })?.kind).not.toBe("pick-up");
  });
  it("with the switch off the pick is what it was", () =>
    expect(pickNextTrip([ticked("a", "2026-03-03T10:00:00Z")], now, "new")?.kind).toBe(
      "latest-kept",
    ));
});
```

`src/lib/saved/older-saves.test.ts` (add):

```ts
// `trip(over)` is this file's builder. Add `dayOf(marks)`: one day whose stops carry those marks.
it("a kept trip's row carries its progress line when the switch is on", () => {
  const t = trip({ savedAt: "2026-01-01T00:00:00.000Z", days: [dayOf(["done", "open"])] });
  expect(tripsToSaved([t], { progress: true, now })[0].progress).toBe("1 of 2 seen");
  expect(tripsToSaved([t])[0].progress).toBeUndefined();
});
```

`src/components/features/Dashboard/NextTripBand.test.tsx` (happy-dom; `vi.mock("./NextTripWeather", () => ({ default: () => null }))`; render with `render` from `@solidjs/web`):

```ts
it("a pick-up says how many are left and links into the walk", () => {
  mount({ kind: "pick-up", trip: tripWith(["done", "open", "skipped", "open", "open", "open"]) }); // 5 left
  expect(host.textContent).toContain("5 left");
  const link = host.querySelector("a")!;
  expect(link.textContent).toContain("Pick up where you left off");
  expect(link.getAttribute("href")).toBe("/trips/t1?view=left");
});
it("the other kinds still say Open and link to the trip", () => {
  mount({ kind: "latest-kept", trip: tripWith(["done", "open"]) });
  expect(host.querySelector("a")!.getAttribute("href")).toBe("/trips/t1");
  expect(host.textContent).not.toContain("left");
});
```

`src/routes/trips/index.test.tsx` (add `progressOn: false` to `h`, reset it in `beforeEach`, and mock `~/lib/api/entitlements` spreading the real module with `useTripProgress: () => () => h.progressOn`; `trip(id, over)`, `mount()`, `flush()` and `text()` are the file's own; add the same `dayOf(marks)`):

```ts
it("a card says how much of the trip was seen", async () => {
  h.progressOn = true;
  h.db.kept = [trip("t1", { days: [dayOf(["done", "open"])] })];
  mount();
  await flush();
  expect(text()).toContain("1 of 2 seen");
});
it("a card says nothing of it with the switch off", async () => {
  h.progressOn = false;
  h.db.kept = [trip("t1", { days: [dayOf(["done", "open"])] })];
  mount();
  await flush();
  expect(text()).not.toContain("seen");
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/dashboard/next-trip.test.ts src/lib/saved/older-saves.test.ts src/components/features/Dashboard/NextTripBand.test.tsx src/routes/trips/index.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- **`pickNextTrip`:** after the `ahead` branch and before the `tracking === "new"` branch, when `opts?.progress`: own kept trips (`t.savedAt && !t.owner`) with no `finishedAt` whose `progressOf` has `seen > 0 && left > 0`, sorted by `lastTickedMs` descending (ties by `updatedAtMs`). The first is `{ kind: "pick-up" }`. (P2, owner.)
- **`NextTripBand`:** for `"pick-up"` the kicker is `continue your latest trip` (the band's existing words), the meta's stop count is replaced by `` `${left} left` ``, the link text is `Pick up where you left off` and its `href` is `pickUpHref(trip.id)`. Decide the href and label inside stable accessors, not in the JSX attribute.
- **`LoggedInDashboard`:** `const progressOn = useTripProgress()`, passed as `{ progress: progressOn() }`.
- **`/trips` card:** `CardBody` gains `progress?: string`, drawn under the city line as `<p class="mt-2 font-coord text-[10px] uppercase tracking-[0.12em] text-muted-foreground">`. The list passes `progressOn() ? cardProgressLine(trip, new Date()) : undefined`. Not on the Recently deleted rows.
- **`/saved` row:** `use-saved-items.ts` calls `const progressOn = useTripProgress()` once at the top of the hook and passes `{ progress: progressOn() }` into `composeTripRows` inside the `items` memo; `SavedRow` draws `progress` as one more `meta` span after the stop count.

- [ ] **Step 4: Run the tests, the typecheck and the size check**

Run: `pnpm test src/lib/dashboard src/lib/saved src/components/features/Dashboard src/routes/trips/index.test.tsx && pnpm typecheck && pnpm build && pnpm size`
Expected: PASS and `size budget ok`. This task touches `/`, `/trips` and `/saved`.

- [ ] **Step 5: Commit**

```bash
git add src/routes/trips/index.tsx src/routes/trips/index.test.tsx src/lib/saved src/components/saved/SavedRow.tsx src/lib/dashboard/next-trip.ts src/lib/dashboard/next-trip.test.ts src/components/features/Dashboard/NextTripBand.tsx src/components/features/Dashboard/NextTripBand.test.tsx src/components/features/Dashboard/LoggedInDashboard.tsx
git commit -m "feat(trip-progress): progress on trip cards and Pick up on the Continue band

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: The trip header: progress, the Finished stamp and "Earned here"

**Files:**

- Create: `src/components/trip/TripProgressLine.tsx`, `src/components/trip/TripProgressLine.test.tsx`
- Modify: `src/components/trip/TripOverview.tsx` (`TripPage`, and after the `<TripHero …/>` call near line 520)
- Modify: `src/routes/trips/[id].tsx` (the `overview` object near line 502; the heal effect)
- Modify: `src/routes/trips/[id].day.test.tsx` (the entitlements mock at line 136, and new cases)

**Interfaces:**

- Consumes: `progressOf`, `progressLine`, `stampOf`, `earnedLine`, `TripStamp` (Task 2); `useTripProgressExtras`, `tripProgressApi`, `createFinishHeal`, `toastForFinish` (Task 4); `useTripProgress` (Task 1).
- Produces:
  - `TripPage.progressOn: () => boolean`
  - `TripPage.onPickUp?: () => void` (given only to the owner with the switch on; Task 7 makes it open the walk)
  - `TripProgressLine` props: `{ line?: string; stamp?: TripStamp; left: number; earned?: string; onPickUp?: () => void }`

- [ ] **Step 1: Write the failing tests**

`src/components/trip/TripProgressLine.test.tsx` (happy-dom):

```ts
it("draws nothing with nothing to say", () => {
  mount({ left: 3 });
  expect(host.querySelector("[data-testid=trip-progress]")).toBeNull();
});
it("under way: the count, the last walk and the Pick up button", () => {
  const onPickUp = vi.fn();
  mount({ line: "7 of 12 seen · last walked 3 Mar", left: 5, onPickUp });
  expect(host.textContent).toContain("7 of 12 seen · last walked 3 Mar");
  const button = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Pick up where you left off"),
  )!;
  button.click();
  expect(onPickUp).toHaveBeenCalledTimes(1);
});
it("no Pick up with nothing left, or for someone who cannot walk it", () => {
  mount({ line: "12 of 12 seen", left: 0, onPickUp: vi.fn() });
  expect(host.querySelector("button")).toBeNull();
  mount({ line: "7 of 12 seen", left: 5 });
  expect(host.querySelector("button")).toBeNull();
});
it("finished: the stamp, what is left, and a short Pick up", () => {
  mount({
    stamp: { text: "Finished 3 Mar · over 2 visits", tail: "3 left" },
    left: 3,
    onPickUp: vi.fn(),
  });
  expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toBe(
    "Finished 3 Mar · over 2 visits",
  );
  expect(host.textContent).toContain("3 left");
  expect(
    [...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Pick up"),
  ).toBe(true);
});
it("the stamp replaces the count line", () => {
  mount({ line: "12 of 12 seen", stamp: { text: "Every stop · 12 Apr" }, left: 0 });
  expect(host.textContent).not.toContain("12 of 12 seen");
});
it("earned here links to the achievements page", () => {
  mount({
    stamp: { text: "Every stop · 12 Apr" },
    left: 0,
    earned: "Earned here: Unfinished Business · Trailhead Silver",
  });
  const a = host.querySelector("a")!;
  expect(a.getAttribute("href")).toBe("/achievements");
  expect(a.textContent).toBe("Earned here: Unfinished Business · Trailhead Silver");
});
```

`src/routes/trips/[id].day.test.tsx`. This file draws the real page over a mocked transport: `h.calls` records every RPC by method name, `h.answers[method]` is the answer's init object, and `calls(method)`, `mountOverview()`, `mountDay()`, `walked(name)`, `click()`, `rows()`, `text()`, `signInAs()` and `settle()` already exist. Add to its harness, once, for Tasks 6, 7 and 9:

- `h.progressOn` and `h.progressKnown`, both reset in `beforeEach` to `false` and `true`. Off by default, so the file's existing tests see no new call.
- `h.failOn: Record<string, unknown>`, reset to `{}`; the transport mock throws `h.failOn[method.name]` when it is set, before the `h.fail` check.
- In the entitlements mock at line 136: `useTripProgress: () => () => (h.read(), h.progressOn)`, `useTripProgressKnown: () => () => (h.read(), h.progressKnown)`, and `noteTripProgressOff` wrapping the real one so that a `true` answer also sets `h.progressOn = false` and calls `h.bump()`.
- `const seen = (id: string, i: number, over = {}) => stop(id, i, { mark: "done", statusAt: "2026-03-03T12:00:00.000Z", ...over });`
- `const progressText = () => host.querySelector('[data-testid="trip-progress"]')?.textContent ?? "";`

Then add:

```ts
describe("trip page: progress", () => {
  beforeEach(() => {
    signInAs("u1");
    h.progressOn = true;
    h.search = { view: "overview" };
  });
  it("shows the count, and it moves with a tick before the server answers", async () => {
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1), stop("s3", 2)])] });
    h.hang = "MarkStop";
    await mountOverview();
    expect(progressText()).toContain("1 of 3 seen");
    click(walked("Stop s2"));
    await vi.waitFor(() => expect(progressText()).toContain("2 of 3 seen"));
    h.answerNow();
  });
  it("shows the stamp once the trip is finished, and what it earned", async () => {
    h.trip = makeTrip({
      finishedAt: "2026-03-03T12:00:00.000Z",
      days: [
        day(1, [seen("s1", 0), stop("s2", 1, { mark: "skipped" })], {
          completedAt: "2026-03-03T12:00:00.000Z",
        }),
      ],
    });
    h.answers.GetTripProgress = {
      earned: [{ id: "unfinished-business", title: "Unfinished Business" }],
    };
    await mountOverview();
    expect(host.querySelector('[data-testid="trip-stamp"]')?.textContent).toMatch(
      /^Finished \d Mar/,
    );
    expect(progressText()).toContain("1 left");
    await vi.waitFor(() => expect(progressText()).toContain("Earned here: Unfinished Business"));
  });
  it("shows none of it with the switch off, and asks nothing", async () => {
    h.progressOn = false;
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    await mountOverview();
    expect(host.querySelector('[data-testid="trip-progress"]')).toBeNull();
    expect(calls("GetTripProgress")).toHaveLength(0);
    expect(calls("CompleteTripDay")).toHaveLength(0);
  });
  it("someone else's trip shows the count, no Pick up, and asks nothing", async () => {
    h.trip = makeTrip({
      ...together,
      owner: { id: "u2", displayName: "Ana" },
      viewerRole: "co_planner",
      days: [day(1, [seen("s1", 0), stop("s2", 1)])],
    });
    await mountOverview();
    expect(progressText()).toContain("1 of 2 seen");
    expect(progressText()).not.toContain("Pick up");
    expect(calls("GetTripProgress")).toHaveLength(0);
  });
  it("a finishing tick does not redraw Overview", async () => {
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    await mountOverview();
    const title = host.querySelector("h1");
    h.trip = makeTrip({
      finishedAt: "2026-12-17T12:00:00.000Z",
      days: [day(1, [seen("s1", 0), seen("s2", 1)], { completedAt: "2026-12-17T12:00:00.000Z" })],
    });
    click(walked("Stop s2"));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="trip-stamp"]')).not.toBeNull());
    expect(host.querySelector("h1")).toBe(title);
  });
  it("asks CompleteTripDay once for a trip with nothing left and no finish, and says Trip finished", async () => {
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1, { mark: "skipped" })])] });
    h.answers.CompleteTripDay = { tripCompleted: true };
    await mountOverview();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("Trip finished"));
    expect(calls("CompleteTripDay").map((c) => c.message)).toMatchObject([
      { tripId: "t1", dayId: "d1", stopsDone: 1 },
    ]);
    await qc.invalidateQueries();
    settle();
    expect(calls("CompleteTripDay")).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/components/trip/TripProgressLine.test.tsx "src/routes/trips/[id].day.test.tsx"`
Expected: FAIL.

- [ ] **Step 3: Implement**

- **`TripProgressLine`:** one `<section data-testid="trip-progress" class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">`, drawn only when `line`, `stamp` or `earned` is set.
  - The stamp is a `Badge variant="secondary"` with `font-coord text-[10px] uppercase tracking-[0.12em]` and `data-testid="trip-stamp"`, the same classes as "Day finished" in `TripDaySection.tsx`.
  - The count line is a `<p>` in `font-coord text-[11px] uppercase tracking-[0.14em] text-muted-foreground`.
  - Pick up is a `Button variant="outline" size="sm"` with `min-h-11`, shown when `onPickUp && left > 0`. Its label is `Pick up where you left off` under way and `Pick up` beside a stamp, preceded there by the tail text.
  - "Earned here" is an `<a href="/achievements">` on its own row (`basis-full`), `text-sm text-muted-foreground hover:underline`.
- **`TripOverview`:** build the texts from the live trip, not the keyed plan.

```tsx
const progress = createMemo(() => {
  const t = trip();
  return t ? progressOf(t, (id, server) => marks.shown(id, server)) : undefined;
});
const extras = useTripProgressExtras(page.tripId, () => page.progressOn() && isOwner());
```

Draw `<Show when={page.progressOn() && progress()}>` directly after `<TripHero …/>`, passing `line`, `stamp` (from `trip()`, so it follows `finishedAt`), `left`, `earned` (`earnedLine(extras.data?.earned ?? [])`, read only when `extras.isSuccess`) and `onPickUp={page.onPickUp}`. Every read of the trip here goes through `trip()`; `t` inside the keyed block is the plan and has no marks.

- **`routes/trips/[id].tsx`:** `const progressOn = useTripProgress()`; `overview.progressOn = progressOn`; `overview.onPickUp` is `undefined` for now when not the owner or the switch is off, and otherwise a function Task 7 fills (until then it calls `showView("day")`).
- **Size.** `/trips/[id]` may not be raised. If `pnpm size` puts it over after this task, load `~/lib/trips/finish-heal` and `~/lib/api/trip-progress` with one dynamic `import()` inside the heal effect's apply (they are needed only after the trip is read), and keep `progress.ts` out of the route file: the header's texts are built in `TripOverview`, which is its own chunk.
- **The heal:** one `createFinishHeal` per mounted route, with `completeDay: tripProgressApi.completeDay`, `onFinished: (t, points) => toastForFinish({ tripFinished: true, everyStop: false, points }, { tripId: t.id, tripTitle: t.title, progressOn: true })` and `reread: (id) => void dayApi.fetchTrip(id)`. Run it from an effect whose compute returns the trip only when `isOwner() && progressOn() && navigator.onLine !== false`, and whose apply calls `void heal(t)`.

- [ ] **Step 4: Run the tests, the typecheck and the size check**

Run: `pnpm test src/components/trip "src/routes/trips/[id].day.test.tsx" "src/routes/trips/[id].tracking.test.tsx" && pnpm typecheck && pnpm build && pnpm size`
Expected: PASS and `size budget ok`. This task touches `/trips/[id]`.

- [ ] **Step 5: Commit**

```bash
git add src/components/trip/TripProgressLine.tsx src/components/trip/TripProgressLine.test.tsx src/components/trip/TripOverview.tsx "src/routes/trips/[id].tsx" "src/routes/trips/[id].day.test.tsx"
git commit -m "feat(trip-progress): the trip header's progress, Finished stamp and Earned here

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 7: Leftovers mode: the link, the host and the controller

**Files:**

- Modify: `src/lib/trips/live-day-host.ts`, `src/lib/trips/live-day-host.test.ts`
- Modify: `src/components/liveday/types.ts` (`LiveDayProps.leftovers`)
- Modify: `src/components/liveday/controller.ts`
- Create: `src/components/liveday/controller-left.test.ts`
- Modify: `src/routes/trips/[id].tsx`, `src/routes/trips/[id].day.test.tsx`

**Interfaces:**

- Consumes: everything Task 3 produces; `dayIdOfStop` (Task 2); `useTripProgress`, `useTripProgressKnown` (Task 1); `TripPage.onPickUp` (Task 6).
- Produces (`live-day-host.ts`):
  - `type TripViewName = "day" | "overview" | "left"`
  - `viewFromParam` also accepts `"left"`.
  - `cityFromParam(param: unknown): string | undefined` (a non-empty string, else undefined)
  - `allowedView(asked: TripViewName | undefined, i: { owner: boolean; progressOn: boolean }): TripViewName | undefined`, which answers `undefined` for `"left"` unless both hold, and passes the other two through.
- Produces (`types.ts`): `LiveDayProps.leftovers?: { city?: string; onCity: (cityKey: string) => void }`. Present means the screen is the leftovers walk.
- Produces (`controller.ts`):
  - `LiveDayInput.leftovers?: () => { city?: string } | undefined`, `LiveDayInput.onLeftCity?: (cityKey: string) => void`
  - `export const ORDER_WAIT_MS = 3000`
  - On the controller: `left: () => { cityKey: string | undefined; cityName: string; cities: LeftoverCity[]; end?: { title: string; next?: LeftoverCity } } | undefined`, `ordering: () => boolean`, `pickLeftCity(cityKey: string): void`.

**Every `dayId` read in `controller.ts`, and what it becomes in leftovers mode:**

| Read today                                                                                   | In leftovers mode                                                                                 |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `day` memo: `liveDayOf(trip, p.dayId())` and `q.order(base.dayId)`                           | `leftoversDayOf(trip, session)`, stops in the session's order; the reorder queue is not consulted |
| `loadStartPrefs(tripId(), p.dayId())`, `saveStartPrefs(...)`                                 | keyed `leftDayId(session.cityKey)`                                                                |
| `mark`: `marks.set(untrack(p.dayId), …)`                                                     | `marks.set(dayIdOfStop(trip, stopId), …)`; see the come-back rule below                           |
| `reorder`, `moveToDay`, `remove`, `addStop`, `setLocked`, `suggestOrder`, `acceptSuggestion` | all already stop at `canReorder`, which is false                                                  |
| `canAdd` (`canEdit() && !!api.addStop`, no `canReorder`)                                     | false: add `&& !leftOn()`                                                                         |
| `suggestion` memo (`s.dayId !== p.dayId()`)                                                  | never set, since `suggestOrder` cannot run                                                        |

- [ ] **Step 1: Write the failing tests**

`src/lib/trips/live-day-host.test.ts` (add):

```ts
it("reads ?view=left and ?city=", () => {
  expect(viewFromParam("left")).toBe("left");
  expect(cityFromParam("porto")).toBe("porto");
  expect(cityFromParam("")).toBeUndefined();
  expect(cityFromParam(["a"])).toBeUndefined();
});
it("the walk is for the owner with the switch on; otherwise the link is a plain link", () => {
  expect(allowedView("left", { owner: true, progressOn: true })).toBe("left");
  expect(allowedView("left", { owner: false, progressOn: true })).toBeUndefined();
  expect(allowedView("left", { owner: true, progressOn: false })).toBeUndefined();
  expect(allowedView("overview", { owner: false, progressOn: false })).toBe("overview");
  expect(allowedView(undefined, { owner: true, progressOn: true })).toBeUndefined();
});
```

`src/components/liveday/controller-left.test.ts` (happy-dom; `vi.useFakeTimers()`). Write its own `setup(opts: { leftovers?: { city?: string }; online?: boolean; trip?: Trip }, api: Partial<LiveDayApi> = {})` on the model of `controller.test.ts`'s: it returns `{ ctl, setTrip, setLeft, onLeftCity }`, passes `orderTools: () => true` and `dayId: () => "d1"`, and defaults `trip` to `twoCities()` (the fixture of Task 3). `settle` is `async () => { await vi.advanceTimersByTimeAsync(0); flush(); }`.

```ts
it("opens on the city's open and skipped stops, with skipped shown open", async () => {
  const { ctl } = setup({ leftovers: {} });
  await settle();
  expect(ctl.day()?.dayId).toBe("left:lisbon");
  expect(ctl.stops().map((s) => [s.id, s.status, s.comeBack === true])).toEqual([
    ["a", "open", false],
    ["c", "open", true],
    ["f", "open", false],
  ]);
  expect(ctl.left()).toMatchObject({
    cityKey: "lisbon",
    cityName: "Lisbon",
    cities: [
      { key: "lisbon", count: 3 },
      { key: "porto", count: 2 },
    ],
  });
});
it("tells the host the city it chose", async () => {
  const { onLeftCity } = setup({ leftovers: {} });
  await settle();
  expect(onLeftCity).toHaveBeenCalledWith("lisbon");
});
it("never reorders, adds or locks", async () => {
  const { ctl } = setup(
    { leftovers: {} },
    {
      addStop: vi.fn(),
      setStopLocked: vi.fn(),
      suggestStopOrder: async () => ({
        orderedIds: ["a", "c", "f"],
        beforeMeters: 1,
        afterMeters: 1,
      }),
    },
  );
  await settle();
  expect(ctl.canReorder()).toBe(false);
  expect(ctl.canAdd()).toBe(false);
  expect(ctl.canLock()).toBe(false);
  expect(ctl.reorder(0, 1, "keyboard")).toBe(false);
});
it("orders from the server once, with nothing fixed", async () => {
  const asked: OrderRequest[] = [];
  const { ctl } = setup(
    { leftovers: {} },
    {
      suggestStopOrder: async (r) => (
        asked.push(r),
        { orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 }
      ),
    },
  );
  await settle();
  expect(asked).toHaveLength(1);
  expect(asked[0].points.every((p) => !p.fixed)).toBe(true);
  expect(ctl.stops().map((s) => s.id)).toEqual(["f", "a", "c"]);
});
it("offline opens in trip order and asks nothing", async () => {
  const suggestStopOrder = vi.fn();
  const { ctl } = setup({ leftovers: {}, online: false }, { suggestStopOrder });
  await settle();
  expect(suggestStopOrder).not.toHaveBeenCalled();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});
it("an order call that fails opens in trip order", async () => {
  const { ctl } = setup(
    { leftovers: {} },
    {
      suggestStopOrder: async () => {
        throw new Error("down");
      },
    },
  );
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});
it("waits 3 s at most; a later answer does not reshuffle", async () => {
  let answer!: (a: OrderAnswer) => void;
  const { ctl } = setup(
    { leftovers: {} },
    { suggestStopOrder: () => new Promise((r) => (answer = r)) },
  );
  await settle();
  expect(ctl.ordering()).toBe(true);
  expect(ctl.day()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(ORDER_WAIT_MS);
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
  answer({ orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 });
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});
it("Done sends the tick with the stop's real day, and the stop stays, folded", async () => {
  const sent: MarkInput[] = [];
  const { ctl, setTrip } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("f", "done");
  await settle();
  expect(sent).toEqual([{ tripId: "t1", dayId: "d3", stopId: "f", status: "done" }]);
  setTrip((t) => withStopMark(t, "f", "done")); // the refetch after the tick
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
  expect(ctl.foldedStops().map((s) => s.id)).toEqual(["f"]);
});
it("Not now on a come-back stop sends nothing and folds the row", async () => {
  const markStop = vi.fn(async () => {});
  const { ctl } = setup({ leftovers: {} }, { markStop });
  await settle();
  ctl.mark("c", "skipped");
  await settle();
  expect(markStop).not.toHaveBeenCalled();
  expect(ctl.foldedStops().map((s) => s.id)).toEqual(["c"]);
  ctl.mark("c", "open"); // bring it back: still nothing sent
  await settle();
  expect(markStop).not.toHaveBeenCalled();
  expect(ctl.openStops().map((s) => s.id)).toContain("c");
});
it("Not now on an open stop is an ordinary skip", async () => {
  const sent: MarkInput[] = [];
  const { ctl } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("a", "skipped");
  await settle();
  expect(sent).toEqual([{ tripId: "t1", dayId: "d1", stopId: "a", status: "skipped" }]);
});
it("Done on a come-back stop sends done", async () => {
  const sent: MarkInput[] = [];
  const { ctl } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("c", "done");
  await settle();
  expect(sent).toEqual([{ tripId: "t1", dayId: "d1", stopId: "c", status: "done" }]);
});
it("remembers the start under the left: id, not a day's", async () => {
  const { ctl } = setup({ leftovers: {} });
  await settle();
  ctl.setChoice({ kind: "my_location" });
  expect(loadStartPrefs("t1", "left:lisbon").choice).toEqual({ kind: "my_location" });
  expect(loadStartPrefs("t1", "d1").choice).toBeUndefined();
});
it("another city is a new walk", async () => {
  const { ctl, setLeft } = setup({ leftovers: {} });
  await settle();
  setLeft({ city: "porto" });
  await settle();
  expect(ctl.day()?.dayId).toBe("left:porto");
  expect(ctl.stops().map((s) => s.id)).toEqual(["d", "e"]);
});
it("ends the city: all seen, and what is left elsewhere", async () => {
  const { ctl, setTrip } = setup({ leftovers: { city: "porto" } });
  await settle();
  setTrip((t) => withStopMark(withStopMark(t, "d", "done"), "e", "done"));
  await settle();
  expect(ctl.left()?.end).toEqual({
    title: "All seen in Porto",
    next: { key: "lisbon", name: "Lisbon", count: 3 },
  });
});
it("a trip with nothing left has no city and no stops", async () => {
  const none = ["a", "c", "d", "e", "f"].reduce(
    (trip, id) => withStopMark(trip, id, "done"),
    twoCities(),
  );
  const { ctl, onLeftCity } = setup({ leftovers: {}, trip: none });
  await settle();
  expect(ctl.left()?.cityKey).toBeUndefined();
  expect(ctl.stops()).toEqual([]);
  expect(onLeftCity).not.toHaveBeenCalled();
});
it("without leftovers the controller is the day it always was", async () => {
  const { ctl } = setup({});
  await settle();
  expect(ctl.left()).toBeUndefined();
  expect(ctl.day()?.dayId).toBe("d1");
});
```

`src/routes/trips/[id].day.test.tsx` (add; this file draws the real day screen with the map mocked, so assert on what is on screen and on the address its router mock was given):

```ts
const twoCities = (over: Record<string, unknown> = {}) =>
  makeTrip({
    days: [
      day(1, [stop("s1", 0), stop("s2", 1, { mark: "skipped" })]),
      day(2, [stop("s4", 0, { latitude: 41.15, longitude: -8.61 })], { cityName: "Porto" }),
    ],
    ...over,
  });
describe("trip page: ?view=left", () => {
  beforeEach(() => {
    signInAs("u1");
    h.progressOn = true;
    h.trip = twoCities();
  });
  it("opens the walk for the owner with the switch on, on the city asked for", async () => {
    h.search = { view: "left", city: "porto" };
    await mountDay();
    expect(text()).toContain("Left to see · Porto");
    expect(rows()).toEqual(["s4"]);
  });
  it("waits for the switch before it draws anything", async () => {
    h.search = { view: "left" };
    h.progressKnown = false;
    h.progressOn = false;
    await mount();
    settle();
    expect(dayScreen()).toBeNull();
    expect(text()).not.toContain("Lisbon weekend");
    h.progressKnown = true;
    h.progressOn = true;
    h.bump();
    await vi.waitFor(() => expect(text()).toContain("Left to see · Lisbon"));
  });
  it("is a plain link with the switch off", async () => {
    h.search = { view: "left" };
    h.progressOn = false;
    await mountDay();
    expect(text()).not.toContain("Left to see");
    expect(rows()).toContain("s1"); // day 1, as the same link opens with no ?view=
  });
  it("is a plain link for a co-planner", async () => {
    h.search = { view: "left" };
    h.trip = twoCities({
      ...together,
      owner: { id: "u2", displayName: "Ana" },
      viewerRole: "co_planner",
    });
    await mountDay();
    expect(text()).not.toContain("Left to see");
  });
  it("the switch going off while the walk is open leaves a plain link, not an error", async () => {
    h.search = { view: "left" };
    await mountDay();
    h.progressOn = false;
    h.bump();
    await vi.waitFor(() => expect(text()).not.toContain("Left to see"));
    expect(rows()).toContain("s1"); // day 1, as the same link opens with no ?view=
  });
  it("Pick up on Overview writes view=left and clears the city", async () => {
    h.trip = twoCities({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    h.search = { view: "overview", city: "porto" };
    await mountOverview();
    click(
      [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Pick up where you left off"),
      ),
    );
    expect(h.searchWrites.at(-1)).toEqual({
      next: { view: "left", city: undefined },
      replace: undefined,
    });
  });
  it("the walk's city lands in the address without a new history entry", async () => {
    h.search = { view: "left" };
    await mountDay();
    expect(h.searchWrites).toContainEqual({ next: { city: "lisbon" }, replace: true });
  });
  it("a tick in the walk is sent with the stop's own day", async () => {
    h.search = { view: "left", city: "porto" };
    await mountDay();
    click(row("s4").querySelector(".ld-tick"));
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(1));
    expect(calls("MarkStop")[0].message).toMatchObject({ tripId: "t1", dayId: "d2", stopId: "s4" });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/trips/live-day-host.test.ts src/components/liveday/controller-left.test.ts "src/routes/trips/[id].day.test.tsx"`
Expected: FAIL.

- [ ] **Step 3: Implement the controller**

- `const leftAsk = createMemo(() => p.leftovers?.())` and `const leftOn = createMemo(() => leftAsk() !== undefined)`.
- The session is a signal (`ownedWrite: true`), written only from an effect's apply, never in a memo. The effect's compute returns `{ on: leftOn(), tripId: tripId(), asked: leftAsk()?.city }`. Its apply:
  1. Off: clear the session and the Not-now set.
  2. On, and the session is for this trip and `asked` is undefined or equals its city: keep it. This is what makes the list survive every refetch.
  3. Otherwise build one from `untrack(p.trip)`: `leftoverStops`, then `chooseLeftoverCity(left, { asked, fix: untrack(p.location.fix) ?? undefined })`, `comeBackIds`, `leftoverOrderPlan(left, cityKey, origin)`.
     - `origin` is `resolveStart(leftoversDayOf(trip, { cityKey, order: plan.tripOrder }), untrack(p.location.state), loadStartPrefs(tripId, leftDayId(cityKey)).choice)`'s position, unless that start is `kind: "stop"` and not `chosen` (the "nowhere else to begin" fallback), in which case there is no origin.
     - With a request, `untrack(p.online)`, `p.orderTools?.()` and `api.suggestStopOrder`: set `ordering` true and race the call against `ORDER_WAIT_MS`. Whichever settles first sets the session with `leftoverOrder(plan, answer)`; a rejection or the timer uses `leftoverOrder(plan)`. A token per build drops a result that belongs to an older build.
     - Otherwise set the session at once with `leftoverOrder(plan)`.
     - No city (nothing left): the session is `{ tripId, cityKey: undefined, order: [], comeBack: new Set() }`, and `day` is `{ tripId, dayId: "left:", stops: [] }`.
  4. After the session is set, call `p.onLeftCity?.(cityKey)` when `cityKey !== undefined && asked !== cityKey`.
- `day`: with a session, `leftoversDayOf(p.trip(), session, { movedFar })` with each stop's status as `leftoverStatus(marks.shown(s.id, s.status), comeBack.has(s.id), notNow().has(s.id))` and `comeBack: true` on a come-back stop that is still shown open. While `leftOn()` and there is no session yet, `day` is `undefined`.
- `mark` in leftovers mode:
  - `"skipped"` on a come-back stop the server still has as skipped: add it to Not-now, send nothing.
  - `"open"` on a stop in Not-now: take it out, send nothing.
  - Anything else: `marks.set(dayIdOfStop(trip, stopId), stopId, status)`; drop the stop from Not-now. A stop whose day cannot be found is ignored.
- `canReorder` gains `&& !leftOn()`; `canAdd` gains `&& !leftOn()`.
- The start prefs are loaded and saved under `session ? leftDayId(session.cityKey) : p.dayId()`.
- `left()` is `undefined` outside the mode. Its `cities` are `leftoverCities(leftoverStops(p.trip()))` (live, so counts fall as stops are seen); its `end` is `leftoverEnd({ cityName, statuses: stops().map((s) => s.status), others: cities.filter((c) => c.key !== cityKey) })`.
- `pickLeftCity(key)` calls `p.onLeftCity?.(key)`; the host's address change comes back as `asked` and starts the new walk.

- [ ] **Step 4: Implement the host**

- `live-day-host.ts`: the three additions above. `chooseView`'s `asked` stays `"day" | "overview"`: callers hand it `allowedView(...)` narrowed, and `"left"` short-circuits before it.
- `routes/trips/[id].tsx`:
  - `const progressKnown = useTripProgressKnown()`.
  - `const askedView = () => allowedView(viewFromParam(searchParams.view), { owner: isOwner(), progressOn: progressOn() })`. Replace the three direct `viewFromParam(searchParams.view)` reads (`linkSays`, `view`, `undecided`) with it.
  - `undecided` also holds while `searchParams.view === "left" && !progressKnown()`.
  - The `<Show>` opens `TripDayView` for `view() === "day" || view() === "left"`.
  - `leftovers={view() === "left" ? { city: cityFromParam(searchParams.city), onCity: (key) => setSearchParams({ city: key }, { replace: true }) } : undefined}`.
  - `overview.onPickUp` becomes `() => setSearchParams({ view: "left", city: undefined })`.
  - `showView` and `showDay` also clear `city`.
  - Import nothing from `~/lib/liveday/leftovers` here.

- [ ] **Step 5: Run the tests, the typecheck and the size check**

Run: `pnpm test src/lib/trips/live-day-host.test.ts src/components/liveday/controller-left.test.ts src/components/liveday/controller.test.ts src/components/liveday/controller-order.test.ts "src/routes/trips/[id].day.test.tsx" && pnpm typecheck && pnpm build && pnpm size`
Expected: PASS and `size budget ok`, with `/trips/[id]` at or under 287,752.

- [ ] **Step 6: Commit**

```bash
git add src/lib/trips/live-day-host.ts src/lib/trips/live-day-host.test.ts src/components/liveday/types.ts src/components/liveday/controller.ts src/components/liveday/controller-left.test.ts "src/routes/trips/[id].tsx" "src/routes/trips/[id].day.test.tsx"
git commit -m "feat(trip-progress): the leftovers walk as a mode of the live day

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 8: Leftovers mode: the screen

**Files:**

- Create: `src/components/liveday/LeftSwitcher.tsx`
- Modify: `src/components/liveday/LiveDay.tsx`, `src/components/liveday/StopRow.tsx`, `src/components/liveday/liveday.css`
- Modify: `src/components/liveday/LiveDay.test.tsx`

**Interfaces:**

- Consumes: `ctl.left()`, `ctl.ordering()`, `ctl.pickLeftCity()` and `LiveStop.comeBack` (Tasks 3 and 7); `LiveDayProps.leftovers` (Task 7).
- Produces:
  - `LeftSwitcher` props: `{ cityName: string; cities: readonly LeftoverCity[]; cityKey: string; onPick: (cityKey: string) => void; onOverview?: () => void; waiting?: OverviewWaiting }`
  - `StopRowProps.leftovers?: boolean`

**Every `props.dayId` read in `LiveDay.tsx`, and what it becomes in leftovers mode:**

| Read today                                                               | In leftovers mode                                                                                                                             |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `createLiveDay({ dayId })`                                               | unchanged; also pass `leftovers: () => props.leftovers && { city: props.leftovers.city }` and `onLeftCity: (k) => props.leftovers?.onCity(k)` |
| `fixRole()` and `<FixBlock>`                                             | not drawn                                                                                                                                     |
| `live_day_opened` analytics (`day` number)                               | `day: undefined`, plus `left: true`; no city name                                                                                             |
| `<DaySwitcher>`                                                          | `<LeftSwitcher>`                                                                                                                              |
| `otherDays` (move to another day)                                        | `[]`                                                                                                                                          |
| `dayNumber()` in the add panel                                           | not reached: `ctl.canAdd()` is false                                                                                                          |
| `useRowDrag` `enabled`                                                   | already false through `ctl.canReorder()`                                                                                                      |
| `canRemove` on `StopRow`                                                 | false                                                                                                                                         |
| `center` (line 546: the day's `cityLat`/`cityLon` when no pin gives one) | the first trip day whose city is the walk's                                                                                                   |
| `useRowDrag` `targets` (line 635: other days' `data-day-id`)             | never read: the drag is off, and `LeftSwitcher` draws no `data-day-id`                                                                        |
| `loadPlaces` ("Food & sights")                                           | unchanged                                                                                                                                     |

- [ ] **Step 1: Write the failing tests**

`src/components/liveday/LiveDay.test.tsx`. Its `mount(opts)` gains `leftovers?: LiveDayProps["leftovers"]`, passed straight to `<LiveDay>`; `row(id)`, `click()`, `button(text)`, `names()` and `api` already exist. Add `const twoCities = (): Trip` (the fixture of Task 3) and `const settle = async () => { await Promise.resolve(); flush(); }`, then a new `describe("LiveDay: left to see")`:

```ts
const onCity = vi.fn();
const open = async (over: Parameters<typeof mount>[0] = {}) => {
  mount({ trip: twoCities(), leftovers: { onCity }, ...over });
  await vi.waitFor(() => expect(names().length).toBeGreaterThan(0));
};
it("is titled Left to see with the city, and counts what is left", async () => {
  await open();
  expect(host.textContent).toContain("Left to see · Lisbon");
  expect(host.textContent).toContain("3 left");
  expect(host.querySelector("[role=tablist][aria-label='Days of the trip']")).toBeNull();
});
it("offers the cities only when two have something left", async () => {
  await open();
  const tabs = [...host.querySelectorAll<HTMLElement>("[data-left-city]")];
  expect(tabs.map((t) => t.textContent?.trim())).toEqual(["Lisbon 3", "Porto 2"]);
  click(tabs[1]);
  expect(onCity).toHaveBeenCalledWith("porto");
});
it("a one-city trip has no switcher", async () => {
  mount({ leftovers: { onCity } });
  await vi.waitFor(() => expect(names().length).toBeGreaterThan(0));
  expect(host.querySelector("[data-left-city]")).toBeNull();
});
it("a come-back row says skipped last time", async () => {
  await open();
  expect(row("c").textContent).toContain("skipped last time");
  expect(row("a").textContent).not.toContain("skipped last time");
});
it("the second action reads Not now, and Skip is gone", async () => {
  await open();
  click(row("a").querySelector(".ld-name"));
  expect(row("a").textContent).toContain("Not now");
  expect(button("Skip")).toBeUndefined();
});
it("has no Add stop, Best order, Fix my day chips, grab handles, Move to day or Remove", async () => {
  await open({ orderTools: true, fixDay: vi.fn() });
  click(row("a").querySelector(".ld-name"));
  for (const label of ["Add stop", "Best order", "Remove"]) expect(button(label)).toBeUndefined();
  expect(host.querySelector('[data-testid="fix-chips"]')).toBeNull();
  expect(row("a").textContent).not.toContain("Move to");
  expect(row("a").querySelector(".ld-grab")).toBeNull();
});
it("shows the pulse while the order is on its way, then the list", async () => {
  let answer!: (a: { orderedIds: string[]; beforeMeters: number; afterMeters: number }) => void;
  api.suggestStopOrder = () => new Promise((r) => (answer = r));
  mount({ trip: twoCities(), leftovers: { onCity }, orderTools: true });
  await settle();
  expect(host.querySelector('[data-testid="ld-ordering"][aria-busy="true"]')).not.toBeNull();
  expect(names()).toEqual([]);
  answer({ orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 });
  await vi.waitFor(() => expect(names()).toEqual(["f", "a", "c"]));
});
it("ends with All seen in Lisbon and a way to Porto", async () => {
  await open();
  for (const id of ["a", "c", "f"]) click(row(id).querySelector(".ld-tick"));
  await vi.waitFor(() => expect(host.textContent).toContain("All seen in Lisbon"));
  click(
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("2 left in Porto")),
  );
  expect(onCity).toHaveBeenCalledWith("porto");
});
it("ends a finished trip with the Every stop stamp", async () => {
  const t = { ...twoCities(), finishedAt: "2026-04-12T12:00:00.000Z" } as Trip;
  const lastOne = ["a", "c", "d", "e"].reduce(
    (trip, id) => withStopMark(trip, id, "done", "2026-04-12T12:00:00.000Z"),
    t,
  );
  mount({ trip: lastOne, leftovers: { onCity } });
  await vi.waitFor(() => expect(names()).toEqual(["f"]));
  click(row("f").querySelector(".ld-tick"));
  await vi.waitFor(() => expect(host.textContent).toContain("All seen in Lisbon"));
  expect(host.querySelector('[data-testid="trip-stamp"]')?.textContent).toMatch(/^Every stop · /);
});
it("a trip with nothing left says so and keeps the way to Overview", async () => {
  const none = ["a", "c", "d", "e", "f"].reduce(
    (trip, id) => withStopMark(trip, id, "done"),
    twoCities(),
  );
  mount({ trip: none, leftovers: { onCity } });
  await settle();
  expect(host.textContent).toContain("Nothing left to see");
  expect(names()).toEqual([]);
});
it("the day screen without leftovers is unchanged", () => {
  mount();
  expect(host.querySelector("[role=tablist][aria-label='Days of the trip']")).not.toBeNull();
  expect(host.textContent).not.toContain("Left to see");
  click(row(names()[0]!).querySelector(".ld-name"));
  expect(button("Skip")).toBeDefined();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/components/liveday/LiveDay.test.tsx`
Expected: FAIL in the new describe only.

- [ ] **Step 3: Implement**

- **`LeftSwitcher`:** the same row and classes `DaySwitcher` uses, so it costs no height: the title `Left to see · {cityName}`, then, only when `cities.length >= 2`, one button per city (`data-left-city`, `aria-pressed`, text `{name} {count}`), then the Overview button with the same waiting count `DaySwitcher` draws. Copy the Overview button's markup from `DaySwitcher.tsx`; do not change `DaySwitcher`.
- **`LiveDay.tsx`:** `const left = () => ctl.left()`.
  - Swap `DaySwitcher` for `LeftSwitcher` under `<Show when={left()}>`, with `onPick={ctl.pickLeftCity}`.
  - Header fallback title: with `left()?.end`, its `title`; with no stops, `Nothing left to see`. The summary line is `` `${ctl.openCount()} left` ``.
  - Under the header, when `left()?.end?.next`: a `ld-chip-btn` reading `` `${next.count} left in ${next.name}` `` that calls `ctl.pickLeftCity(next.key)`. With no `next` and the trip at every stop (`progressOf(props.trip).everyStop`), the stamp text from `stampOf` in the "Day finished" badge classes.
  - While `ctl.ordering()`, the list area is the existing pulse block (`h-full w-full animate-pulse bg-muted`, `aria-busy="true"`, `data-testid="ld-ordering"`).
  - The Every stop stamp carries `data-testid="trip-stamp"`. If the chips, grab handle or tick have other hooks than `fix-chips`, `.ld-grab` and `.ld-tick` in this file's existing tests, use those.
  - `FixBlock`, `otherDays`, `canRemove` and the analytics as the table above.
- **`StopRow`:** with `props.leftovers`, the fallback button's label is `Not now` instead of `Skip`. With `props.stop.comeBack`, `sub()` answers `skipped last time`. Nothing else changes: a folded come-back row still offers "Bring back".
- **`liveday.css`:** only what `LeftSwitcher` needs beyond the classes it reuses.

- [ ] **Step 4: Run the tests, the typecheck and the size check**

Run: `pnpm test src/components/liveday && pnpm typecheck && pnpm build && pnpm size`
Expected: PASS and `size budget ok`. Only `totalJs` may move; the route figures hold.

- [ ] **Step 5: Commit**

```bash
git add src/components/liveday/LeftSwitcher.tsx src/components/liveday/LiveDay.tsx src/components/liveday/StopRow.tsx src/components/liveday/liveday.css src/components/liveday/LiveDay.test.tsx
git commit -m "feat(trip-progress): the Left to see screen, its city switcher and end states

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 9: "Been here" and "Mark them seen"

**Files:**

- Modify: `src/components/trip/TripStopRow.tsx` (`TripStopRowProps`, the mark label near line 320)
- Create: `src/components/trip/SeenBeforeLine.tsx`, `src/components/trip/SeenBeforeLine.test.tsx`
- Modify: `src/components/trip/TripOverview.tsx` (`TripPage`, above the `<For each={t.days}>` near line 686, and the `TripStopRow` call)
- Modify: `src/lib/trips/live-day-host.ts` (`withSeenStops`), `src/lib/trips/live-day-host.test.ts`
- Modify: `src/routes/trips/[id].tsx` (`overview.seenMarked`), `src/routes/trips/[id].day.test.tsx`

**Interfaces:**

- Consumes: `useTripProgressExtras`, `tripProgressApi.markSeen`, `toastForFinish` (Task 4); `beenHereLabel`, `dayIdOfStop` (Task 2); `noteTripProgressOff` (Task 1); `celebrateUnlocks`, `achievementKeys` (`~/lib/api/achievements`); `TRIP_EDIT_UNDO_TTL_MS` (`~/lib/trips/apply-trip-edit`).
- Produces:
  - `TripStopRowProps.seenBefore?: string` (the label, already formatted) and `TripStopRowProps.fromHistory?: boolean`
  - `SeenBeforeLine` props: `{ count: number; busy: boolean; online: boolean; onMark: () => void }`
  - `withSeenStops<T extends Pick<Trip, "days">>(trip: T, stopIds: readonly string[], at?: string): T`, which sets `mark: "done"`, `fromHistory: true`, `statusAt: at`
  - `TripPage.seenMarked: (stopIds: string[]) => void`

- [ ] **Step 1: Write the failing tests**

`src/lib/trips/live-day-host.test.ts` (add):

```ts
it("withSeenStops ticks the stops as seen before", () => {
  const t = withSeenStops(
    tripWith({ stops: [{ id: "s1" }, { id: "s2" }] }),
    ["s2"],
    "2026-12-17T12:00:00.000Z",
  );
  expect(t.days[0].stops[0].mark).toBeUndefined();
  expect(t.days[0].stops[1]).toMatchObject({
    mark: "done",
    fromHistory: true,
    statusAt: "2026-12-17T12:00:00.000Z",
  });
});
```

`src/components/trip/SeenBeforeLine.test.tsx` (happy-dom):

```ts
it("says how many, and marks them on one tap", () => {
  const onMark = vi.fn();
  mount({ count: 3, busy: false, online: true, onMark });
  expect(host.textContent).toContain("You've already seen 3 of these places.");
  const button = host.querySelector("button")!;
  expect(button.textContent).toContain("Mark them seen");
  expect(button.getAttribute("aria-label")).toBe("Mark 3 places you've already seen");
  button.click();
  expect(onMark).toHaveBeenCalledTimes(1);
});
it("one place reads as one", () => {
  mount({ count: 1, busy: false, online: true, onMark: vi.fn() });
  expect(host.textContent).toContain("You've already seen 1 of these places.");
  expect(host.querySelector("button")!.textContent).toContain("Mark it seen");
});
it("draws nothing for none", () => {
  mount({ count: 0, busy: false, online: true, onMark: vi.fn() });
  expect(host.children).toHaveLength(0);
});
it("cannot be tapped while it runs or offline", () => {
  mount({ count: 2, busy: true, online: true, onMark: vi.fn() });
  expect(host.querySelector("button")!.disabled).toBe(true);
  mount({ count: 2, busy: false, online: false, onMark: vi.fn() });
  expect(host.querySelector("button")!.disabled).toBe(true);
});
```

`src/routes/trips/[id].day.test.tsx` (add, on the harness of Task 6; `timestampFromDate` comes from `@bufbuild/protobuf/wkt`, `Code` and `ConnectError` from `@connectrpc/connect`):

```ts
describe("trip page: been here", () => {
  const overviewRow = (id: string) =>
    host.querySelector<HTMLElement>(`main [data-stop-id="${id}"]`)!;
  const seenLine = () => host.querySelector<HTMLElement>('[data-testid="seen-before"]');
  const tapMarkThem = async () => {
    await vi.waitFor(() => expect(seenLine()).not.toBeNull());
    click(seenLine()!.querySelector("button"));
  };
  beforeEach(() => {
    signInAs("u1");
    h.progressOn = true;
    h.search = { view: "overview" };
    h.trip = makeTrip({
      days: [
        day(1, [
          stop("s1", 0),
          stop("s2", 1, { mark: "done" }),
          stop("s3", 2, { mark: "skipped" }),
        ]),
        day(2, [stop("s4", 0)]),
      ],
    });
    h.answers.GetTripProgress = {
      seenBefore: [
        { stopId: "s1", visitedAt: timestampFromDate(new Date("2026-03-14T12:00:00Z")) },
        { stopId: "s2" },
        { stopId: "s3" },
        { stopId: "s4" },
      ],
    };
  });
  it("an open stop seen elsewhere says Been here with the month; a done one never does", async () => {
    await mountOverview();
    await vi.waitFor(() => expect(overviewRow("s1").textContent).toContain("Been here · Mar 2026"));
    expect(overviewRow("s2").textContent).not.toContain("Been here");
    expect(seenLine()!.textContent).toContain("You've already seen 3 of these places.");
  });
  it("sends the ids shown, and the toast counts what the server marked", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1", "s4"] };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("2 marked seen"));
    expect(calls("MarkSeenStops").map((c) => c.message)).toMatchObject([
      { tripId: "t1", stopIds: ["s1", "s3", "s4"] },
    ]);
    expect(overviewRow("s1").textContent).toContain("Seen before");
    expect(overviewRow("s2").textContent).toContain("Walked");
    expect(overviewRow("s3").textContent).not.toContain("Seen before");
  });
  it("Undo reopens exactly the marked stops, each on its own day", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1", "s4"] };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.some((t) => t.id === "seen-t1")).toBe(true));
    await toasts.find((t) => t.id === "seen-t1")!.action!.run!();
    settle();
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(2));
    expect(
      calls("MarkStop").map((c) => [c.message.dayId, c.message.stopId, c.message.status]),
    ).toEqual([
      ["d1", "s1", TripStopStatus.OPEN],
      ["d2", "s4", TripStopStatus.OPEN],
    ]);
  });
  it("with nothing marked there is no toast and the line is read again", async () => {
    h.answers.MarkSeenStops = { markedStopIds: [] };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(calls("GetTripProgress")).toHaveLength(2));
    expect(toasts).toHaveLength(0);
  });
  it("a finish from the bulk mark says Trip finished once", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1"], tripFinished: true };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("Trip finished"));
    expect(toasts.filter((t) => t.title === "Trip finished")).toHaveLength(1);
  });
  it("Unimplemented hides the line and the suffixes at once, with no toast", async () => {
    h.failOn = { MarkSeenStops: new ConnectError("off", Code.Unimplemented) };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(seenLine()).toBeNull());
    expect(text()).not.toContain("Been here");
    expect(toasts).toHaveLength(0);
  });
  it("another failure says so and changes nothing", async () => {
    h.failOn = { MarkSeenStops: new ConnectError("x", Code.Internal) };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() =>
      expect(toasts.map((t) => t.title)).toContain(
        "We couldn't mark those places. Nothing was changed.",
      ),
    );
    expect(overviewRow("s1").textContent).not.toContain("Seen before");
  });
  it("a co-planner sees none of it, and nothing is asked", async () => {
    h.trip = {
      ...h.trip,
      ...together,
      owner: { id: "u2", displayName: "Ana" },
      viewerRole: "co_planner",
    } as never;
    await mountOverview();
    expect(seenLine()).toBeNull();
    expect(text()).not.toContain("Been here");
    expect(calls("GetTripProgress")).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/trips/live-day-host.test.ts src/components/trip/SeenBeforeLine.test.tsx "src/routes/trips/[id].day.test.tsx"`
Expected: FAIL.

- [ ] **Step 3: Implement**

- **`TripStopRow`:** the row's root element gains `data-stop-id={props.stop.id}`. The label under the name becomes: done and `fromHistory` gives `Seen before`; done gives `Walked`; skipped gives `Skipped`. On a row that is open or skipped with `seenBefore` set, add a muted suffix in the same mono classes after the label slot. Both new props are passed apart from `stop`, as `mark` is, because `stop` comes from the plan and the plan carries no ticks.
- **`TripOverview`:**
  - `const seenBefore = createMemo(...)`: from `extras.data?.seenBefore` (only when `extras.isSuccess` and `page.progressOn()` and `isOwner()`), keep the entries whose stop is still open or skipped by `markOf`, as a `Map<stopId, label>` built with `beenHereLabel`.
  - `fromHistoryOf(stopId)`: read from `trip()`, and false when `markOf(stopId) !== "done"` (an unsent reopen must not keep saying "Seen before").
  - `<SeenBeforeLine>` (root `data-testid="seen-before"`) is drawn above the days when the map is not empty, with `online={online()}`.
  - `markSeen` is an async handler, with a busy signal:
    1. `await marks.flush()`.
    2. `const res = await tripProgressApi.markSeen({ tripId, stopIds: [...seenBefore().keys()] })`.
    3. `marks.drop(res.markedStopIds)`, then `page.seenMarked(res.markedStopIds)`.
    4. `celebrateUnlocks(res.unlocked)`; invalidate `achievementKeys.all` when it is not empty.
    5. With `res.markedStopIds.length > 0`: `showToast({ id: \`seen-${tripId}\`, title: \`${n} marked seen\`, ttlMs: TRIP_EDIT_UNDO_TTL_MS, action: { label: "Undo", run } })`, where `run`calls`marks.set(dayIdOfStop(trip(), id), id, "open")`for each marked id whose day is found. Then`toastForFinish(res, { tripId, tripTitle, progressOn: true })`.
    6. With none marked: `void extras.refetch()` and no toast.
    7. On an error: `noteTripProgressOff(queryClient, err)`; when that answers false, `showToast({ id: \`seen-${tripId}\`, title: "We couldn't mark those places. Nothing was changed." })`. Never log the request.
- **`routes/trips/[id].tsx`:** `overview.seenMarked = (ids) => { queryClient.setQueryData(tripKeys.detail(params.id!), (old) => old ? withSeenStops(old, ids) : old); void queryClient.invalidateQueries({ queryKey: tripKeys.detail(params.id!) }); void queryClient.invalidateQueries({ queryKey: tripKeys.progress(params.id!) }); void queryClient.invalidateQueries({ queryKey: tripKeys.list() }); }`.

- [ ] **Step 4: Run the tests, the typecheck and the size check**

Run: `pnpm test src/components/trip src/lib/trips "src/routes/trips/[id].day.test.tsx" && pnpm typecheck && pnpm build && pnpm size`
Expected: PASS and `size budget ok`.

- [ ] **Step 5: Commit**

```bash
git add src/components/trip/TripStopRow.tsx src/components/trip/SeenBeforeLine.tsx src/components/trip/SeenBeforeLine.test.tsx src/components/trip/TripOverview.tsx src/lib/trips/live-day-host.ts src/lib/trips/live-day-host.test.ts "src/routes/trips/[id].tsx" "src/routes/trips/[id].day.test.tsx"
git commit -m "feat(trip-progress): Been here on stops and one-tap Mark them seen with Undo

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 10: The stamp on shared trips and the recap line

**Files:**

- Modify: `src/lib/api/entitlements.ts`, `src/lib/api/entitlements.test.ts`
- Create: `src/components/trip/TripStampLine.tsx`, `src/components/trip/TripStampLine.test.tsx`
- Modify: `src/components/social/SharedTripView.tsx`
- Create: `src/components/social/SharedTripView.test.tsx`
- Modify: `src/components/recap/RecapCards.tsx` (`Days`, near line 227)
- Create: `src/components/recap/RecapDays.test.tsx`

**Interfaces:**

- Consumes: `stampText`, `progressOf`, `finishOnLine` (Task 2).
- Produces: `TripStampLine` props `{ finishedAt?: string; everyStop?: boolean; everyStopAt?: string; visits?: number; tone?: "hero" | "card"; class?: string }`. It reads the switch itself (`useTripStampShown`) and draws nothing without `finishedAt`. These three facts are all `/share/[code]` and `/j/[code]` will have, so they adopt it by passing them (see "Follow-up").
- Produces (`entitlements.ts`):
  - `stampShown(data: Entitlements | null | undefined): boolean`: `null` (the signed-out answer) is true; a loaded answer is its `tripProgress`; `undefined` (still loading) is false.
  - `useTripStampShown(): () => boolean`, which is `stampShown(query.data)` over `useEntitlements()`. (P1, owner.) Checked in the code: `fetchEntitlements` answers `null` when there is no token and `useEntitlements` is never disabled, so a signed-out visitor's `data` is `null`, not `undefined`.

Scope note: `SharedTripView` is what `/t/[code]` and `/friends/trips/[id]` draw, so both get the stamp. `/share/[code]` and `/j/[code]` get nothing: see "Spec conflicts" at the end.

- [ ] **Step 1: Write the failing tests**

`src/lib/api/entitlements.test.ts` (add):

```ts
it("the stamp shows to a signed-out visitor, and follows the switch for a signed-in one", () => {
  expect(stampShown(null)).toBe(true);
  expect(stampShown(undefined)).toBe(false);
  expect(stampShown({ ...mapEntitlements({}), tripProgress: true })).toBe(true);
  expect(stampShown({ ...mapEntitlements({}), tripProgress: false })).toBe(false);
});
```

`src/components/trip/TripStampLine.test.tsx` (happy-dom; the entitlements mock below; `vi.setSystemTime(new Date("2026-12-17T12:00:00Z"))`):

```ts
it("draws the stamp from the three facts alone", () => {
  h.shown = true;
  mount({ finishedAt: "2026-03-03T12:00:00Z", visits: 2 });
  expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toMatch(
    /^Finished \d Mar · over 2 visits$/,
  );
});
it("every stop", () => {
  h.shown = true;
  mount({ finishedAt: "2026-03-03T12:00:00Z", everyStop: true });
  expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toMatch(
    /^Every stop · \d Mar$/,
  );
});
it("nothing without a finish, and nothing when it is not to be shown", () => {
  h.shown = true;
  mount({ everyStop: true, visits: 3 });
  expect(host.children).toHaveLength(0);
  h.shown = false;
  mount({ finishedAt: "2026-03-03T12:00:00Z" });
  expect(host.children).toHaveLength(0);
});
```

`src/components/social/SharedTripView.test.tsx` (happy-dom; mock `~/components/features/Globe/TripGlobe` and `~/components/itinerary/LazyCheck` as empty components; mock `~/lib/api/entitlements` spreading the real module with `useTripStampShown: () => () => h.shown`; fix the clock with `vi.setSystemTime(new Date("2026-12-17T12:00:00Z"))`):

```ts
it("a finished trip carries its stamp line, and nothing else about progress", () => {
  h.shown = true;
  mount(
    tripWith({ finishedAt: "2026-03-03T12:00:00Z", walkVisits: 2, marks: ["done", "skipped"] }),
  );
  expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toMatch(
    /^Finished \d Mar · over 2 visits$/,
  );
  expect(host.textContent).not.toContain("left");
  expect(host.textContent).not.toContain("Pick up");
  expect(host.textContent).not.toContain("seen");
});
it("an unfinished trip has no stamp", () => {
  h.shown = true;
  mount(tripWith({ marks: ["done", "open"] }));
  expect(host.querySelector("[data-testid=trip-stamp]")).toBeNull();
});
it("no stamp when it is not to be shown", () => {
  h.shown = false;
  mount(tripWith({ finishedAt: "2026-03-03T12:00:00Z", marks: ["done"] }));
  expect(host.querySelector("[data-testid=trip-stamp]")).toBeNull();
});
```

`src/components/recap/RecapDays.test.tsx` (happy-dom; render `RecapCardView` with a `days` card built by `create(RecapCardSchema, { card: { case: "days", value: {...} } })`; the same entitlements mock):

```ts
it("the days card says when the trip was finished", () => {
  h.shown = true;
  mount({
    daysTotal: 3,
    daysCompleted: 3,
    headline: "Every day walked",
    finishedOn: "2026-03-03",
    visits: 2,
    everyStop: false,
  });
  expect(host.textContent).toContain("Finished 3 Mar · over 2 visits");
});
it("an old server's card, or the switch off, adds no line", () => {
  h.shown = true;
  mount({
    daysTotal: 3,
    daysCompleted: 3,
    headline: "Every day walked",
    finishedOn: "",
    visits: 0,
    everyStop: false,
  });
  expect(host.querySelector("[data-testid=recap-finish]")).toBeNull();
  h.shown = false;
  mount({
    daysTotal: 3,
    daysCompleted: 3,
    headline: "x",
    finishedOn: "2026-03-03",
    visits: 2,
    everyStop: false,
  });
  expect(host.querySelector("[data-testid=recap-finish]")).toBeNull();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/api/entitlements.test.ts src/components/social/SharedTripView.test.tsx src/components/recap/RecapDays.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- **`TripStampLine`:** one `font-coord` upper-case line with `data-testid="trip-stamp"`, whose text is `stampText(props, new Date())`. `tone="hero"` uses `text-hero-foreground/75` (inside a hero every token takes its dark value, so no card `Badge` there); `tone="card"`, the default, uses `text-muted-foreground`. It imports nothing trip-shaped: no `Trip`, no `progressOf`.
- **`SharedTripView`:** under the hero's meta row, `<TripStampLine tone="hero" finishedAt={props.trip.finishedAt} everyStop={progress().everyStop} everyStopAt={progress().everyStopAt} visits={props.trip.walkVisits} />`, with `progress` a memo of `progressOf(props.trip)`. Only the stamp line: never the tail, never Pick up.
- **`Days`:** one `<p class="rc-headline" data-testid="recap-finish">` under the existing headline, drawn when `useTripStampShown()()` and `finishOnLine(props.card, new Date())` answer. No new CSS class.

- [ ] **Step 4: Run the tests, the typecheck and the size check**

Run: `pnpm test src/lib/api/entitlements.test.ts src/components/social src/components/recap && pnpm typecheck && pnpm build && pnpm size`
Expected: PASS and `size budget ok`. This task touches `/t/[code]`, `/friends/trips/[id]`, `/recap/trip/[tripId]` and `/r/[code]`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/api/entitlements.ts src/lib/api/entitlements.test.ts src/components/social/SharedTripView.tsx src/components/social/SharedTripView.test.tsx src/components/recap/RecapCards.tsx src/components/recap/RecapDays.test.tsx
git commit -m "feat(trip-progress): the Finished stamp on shared trips and the recap days card

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 11: The time of a tick (`marked_at`)

The server's rule, read from loci-connect-api main (`internal/domain/gamification/stop_visit.go`, `walkTime`): `marked_at` dates the walk when it is not after the server's now and no more than `MaxLateTick` (7 days) old; otherwise the server uses its own now. A fix that places the traveller at the stop still wins over it. So a wrong or missing time can only fall back to today's behaviour.

**Files:**

- Modify: `src/lib/liveday/marks.ts` (`MarkInput`, `Want`, `parseWant`, `put`, `set`, `attempt`, `MarksDeps`), `src/lib/liveday/marks.test.ts`
- Modify: `src/lib/api/gamification.ts` (`useMarkStop`), and create `src/lib/api/gamification-mark.test.ts`
- Modify: `src/routes/trips/[id].tsx` (`dayApi.markStop`), `src/routes/itinerary/index.tsx` (its `markStop`), `src/components/features/Dashboard/TodayFix.tsx:45-51`

**Interfaces:**

- Produces (`marks.ts`):
  - `MarkInput.markedAt?: number` (epoch milliseconds: when the traveller made the choice on this device)
  - `MarksDeps.now?: () => number` (defaults to `Date.now`)
  - The stored entry becomes `{ dayId, status, id, at }`. The key stays `loci.liveday.marks.v2:…`: an entry with no `at`, or one that is not a finite number, reads as a tick with no time.
- Produces (`gamification.ts`):
  - `markStopRequest(v: { tripId: string; dayId: string; stopId: string; mark: StopMark; markedAt?: number }): MarkStopRequest`
  - `useMarkStop`'s variables gain `markedAt?: number`.

- [ ] **Step 1: Write the failing tests**

`src/lib/liveday/marks.test.ts` (add; the file's fake store gives `data`, a `Map` of what is on the device, and `tab()`; pass `now: () => clock` to `createMarks`):

```ts
describe("the time of a tick", () => {
  const key = "loci.liveday.marks.v2:u1:t1:a";
  it("a tick is sent with the time it was made", async () => {
    const sent: MarkInput[] = [];
    const m = createMarks({
      ...deps(tab()),
      now: () => 1_700_000_000_000,
      mark: async (i) => void sent.push(i),
    });
    m.set("d1", "a", "done");
    await m.flush();
    expect(sent).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done", markedAt: 1_700_000_000_000 },
    ]);
  });
  it("a kept tick keeps its time on the device and sends it after a reload, not the time of the retry", async () => {
    let clock = 1_700_000_000_000;
    const first = createMarks({
      ...deps(tab()),
      now: () => clock,
      maySend: () => false,
      mark: async () => {
        throw new TypeError("offline");
      },
    });
    first.set("d1", "a", "done");
    await first.flush();
    first.close();
    expect(JSON.parse(data.get(key)!)).toMatchObject({
      dayId: "d1",
      status: "done",
      at: 1_700_000_000_000,
    });
    clock += 3 * 86_400_000; // three days later, another page
    const sent: MarkInput[] = [];
    const second = createMarks({
      ...deps(tab()),
      now: () => clock,
      mark: async (i) => void sent.push(i),
    });
    await second.flush();
    expect(sent).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done", markedAt: 1_700_000_000_000 },
    ]);
  });
  it("an entry stored before this change still sends, with no time", async () => {
    data.set(key, JSON.stringify({ dayId: "d1", status: "done", id: "old.1" }));
    const sent: MarkInput[] = [];
    const m = createMarks({ ...deps(tab()), mark: async (i) => void sent.push(i) });
    expect(m.shown("a", "open")).toBe("done");
    await m.flush();
    expect(sent).toEqual([{ tripId: "t1", dayId: "d1", stopId: "a", status: "done" }]);
    expect("markedAt" in sent[0]).toBe(false);
    expect(data.has(key)).toBe(false);
  });
  it("a time that is not a number is dropped, and the tick is kept", async () => {
    for (const at of ["yesterday", null, Number.NaN, {}]) {
      data.set(key, JSON.stringify({ dayId: "d1", status: "done", id: "x", at }));
      const sent: MarkInput[] = [];
      const m = createMarks({ ...deps(tab()), mark: async (i) => void sent.push(i) });
      await m.flush();
      expect(sent).toEqual([{ tripId: "t1", dayId: "d1", stopId: "a", status: "done" }]);
      m.close();
    }
  });
  it("a newer choice carries its own time, not the older one's", async () => {
    let clock = 1_000;
    const sent: MarkInput[] = [];
    const m = createMarks({
      ...deps(tab()),
      now: () => clock,
      maySend: () => false,
      mark: async (i) => void sent.push(i),
    });
    m.set("d1", "a", "done");
    clock = 5_000;
    m.set("d1", "a", "skipped");
    await m.flush();
    expect(sent.at(-1)).toMatchObject({ status: "skipped", markedAt: 5_000 });
  });
  it("another tab's tick is read with its time", async () => {
    const sent: MarkInput[] = [];
    const m = createMarks({ ...deps(tab()), mark: async (i) => void sent.push(i) });
    data.set(key, JSON.stringify({ dayId: "d1", status: "done", id: "other.1", at: 42_000 }));
    await m.flush();
    expect(sent.at(-1)).toMatchObject({ markedAt: 42_000 });
  });
});
```

`deps(store)` stands for the `MarksDeps` this file's existing tests build (`tripId: "t1"`, `accountId: "u1"`, the store, its timers); reuse the file's own builder under whatever name it has. The file's `keptOn` helper reads only `dayId` and `status`, so the existing assertions hold.

`src/lib/api/gamification-mark.test.ts` (mock `../connect-transport` as `{ transport: {} }`):

```ts
const base = { tripId: "t1", dayId: "d1", stopId: "s1", mark: "done" as const };
it("carries the time the tick was made", () =>
  expect(
    timestampDate(markStopRequest({ ...base, markedAt: 1_700_000_000_000 }).markedAt!).getTime(),
  ).toBe(1_700_000_000_000));
it("leaves it out when there is none", () =>
  expect(markStopRequest(base).markedAt).toBeUndefined());
it("still carries the day, the stop, the status and the device zone", () =>
  expect(markStopRequest(base)).toMatchObject({
    tripId: "t1",
    dayId: "d1",
    stopId: "s1",
    status: TripStopStatus.DONE,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test src/lib/liveday/marks.test.ts src/lib/api/gamification-mark.test.ts`
Expected: FAIL: `markedAt` is never sent, `at` is never stored, `markStopRequest` does not exist.

- [ ] **Step 3: Implement**

- **`marks.ts`:** `Want` gains `at?: number`. `set` stamps `at: (deps.now ?? Date.now)()`. `put` writes `at` into the entry beside `id`. `parseWant` reads `at` only when `typeof v.at === "number" && Number.isFinite(v.at)`. `attempt` adds `markedAt: sent.at` to the input only when `sent.at !== undefined`. Nothing else moves: `raw` is still the whole entry, so "is this the latest choice" compares as before.
- **No key bump and no rewrite of old entries.** An old entry is read, sent with no time (the server dates it now, as it does today) and removed when it is answered, so the old shape drains by itself. A tab still running the old code ignores `at` and keeps working.
- **`gamification.ts`:** move the request out of `mutationFn` into `markStopRequest`; `markedAt` becomes `timestampFromDate(new Date(v.markedAt))` when given.
- **The three hosts** pass `markedAt: input.markedAt` into `markStop.mutate`. Every tick sends it, online or kept (my call): the server bounds it, and a device clock that runs ahead is ignored there.
- Do not clamp or drop an old time on the client. The 7-day limit is the server's, and a second copy of it here could disagree.

- [ ] **Step 4: Run the tests and the typecheck**

Run: `pnpm test src/lib/liveday/marks.test.ts src/lib/api/gamification-mark.test.ts src/components/liveday "src/routes/trips/[id].day.test.tsx" src/components/features/Dashboard && pnpm typecheck`
Expected: PASS. An existing assertion that compares a whole `MarkInput` with `toEqual` now also sees `markedAt`: give that test a fixed `now`, or assert with `toMatchObject`. This includes the walk's tick assertions written in Task 7.

- [ ] **Step 5: Commit**

```bash
git add src/lib/liveday/marks.ts src/lib/liveday/marks.test.ts src/lib/api/gamification.ts src/lib/api/gamification-mark.test.ts "src/routes/trips/[id].tsx" src/routes/itinerary/index.tsx src/components/features/Dashboard/TodayFix.tsx
git commit -m "feat(trip-progress): a tick carries the time it was made (marked_at)

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 12: The full check

**Files:**

- Modify, only if a figure is over: `size-budget.json`

**Interfaces:**

- Consumes: everything above. Produces nothing.

- [ ] **Step 1: Run the whole suite and the static checks**

Run: `pnpm test && pnpm typecheck && pnpm lint && pnpm lint:solid && pnpm format:check`
Expected: all pass, with no new Solid lint warnings (`solid/reactivity` in particular).

- [ ] **Step 2: Build and check the size budget under Node 24**

Run: `node --version && pnpm build && pnpm size`
Expected: `v24.…`, then `size budget ok`. `/trips/[id]` at or under 287,752.

`/trips/[id]` is never raised: if it is over, move code out of `src/routes/trips/[id].tsx` behind a dynamic `import()` or into the Overview or day chunk (see Task 6's size note) until it holds. For any other route that is over: first confirm nothing outside `src/components/liveday/**` imports `~/lib/liveday/leftovers` (`grep -rn "liveday/leftovers" src --include='*.ts' --include='*.tsx' | grep -v "src/components/liveday\|src/lib/liveday"` prints nothing). Raise another route's figure only when the growth is this feature's own code on that route, by the measured amount, naming the route in the commit message. `totalJs` may rise by the leftovers code.

- [ ] **Step 3: Check the switch-off page is today's page**

Run: `grep -rn "useTripProgress\b\|useTripStampShown\|progressOn" src --include='*.tsx' --include='*.ts' | grep -v "\.test\."`
Expected: every new surface (the card line, the band, the header line, `onPickUp`, `?view=left`, the Been here line and suffix, the Every stop toast, the heal, the share stamp, the recap line) sits behind one of these. A surface that is not on the list is a bug: gate it and add its "switch off" test to the task that owns it.

- [ ] **Step 4: Manual pass against a local server with `TRIP_PROGRESS_ENABLED=true`**

Walk the spec's verification list: tick across days, leave, reopen; Pick up shows only open and skipped stops; a skipped stop shows open with "skipped last time"; finish; see the stamp and "Earned here"; go offline in the walk, tick, come back online and see the tick land on its own day. Then restart the server with the flag off and confirm none of it shows.

- [ ] **Step 5: Commit, only if `size-budget.json` changed**

```bash
git add size-budget.json
git commit -m "chore(size): raise <route> for trip progress

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Spec conflicts found in the current code

1. **`/share/[code]` and `/j/[code]` cannot carry the stamp yet.** The spec lists them with `/t`. `/share/[code]` draws `loci.share.SharedContent` (`ItineraryContent` has no finish field), and `/j/[code]` draws `TripInvitePreview` (title, city, dates, day count, members). Neither holds a `TripDraft`. Only `SharedTripView` does, and it serves `/t/[code]` and `/friends/trips/[id]`. Task 10 stamps those two; the other two are the follow-up below.
2. **A signed-out visitor has no switch to read.** `fetchEntitlements` answers `null` without a token, while the server writes and serves `finished_at` whatever the switch says. "The stamp shows on public share pages" and "every surface hides when the switch is false" cannot both hold for that visitor. See P1.
3. **Finish flags now arrive with 0 points.** `toastForMark` prints `+${points} field score` unconditionally, and has three callers. With the merged server, a finish with points off or from history would read "+0 field score" today, switch or no switch. Task 4 fixes the copy for all three.
4. **`planOf` would redraw Overview on a finishing tick.** It strips marks and `completedAt` only. `finishedAt`, `walkVisits`, `statusAt` and `fromHistory` all change with a tick. Task 1 strips them.
5. **`useMarkStop` invalidates only the trip's detail.** The card line and the Continue band read the list queries, so they would stay stale after a tick. Task 1 invalidates the lists too.
6. **The design's `orderRequest` cannot be reused for the walk.** It rejects more than 25 stops and fixes every stop that is not open, and a come-back stop is skipped on the server. Task 3 builds the request itself.
7. **`canAdd` does not depend on `canReorder`.** Forcing `canReorder` false, as the spec says, would leave "Add stop" on the walk. Task 7 turns it off explicitly.
8. **The web has no `CompleteTripDay` call today**, and kept ticks store no time (`{ dayId, status, id }`). Task 4 adds the call; Task 11 adds the time to the tick store and sends `marked_at`.
9. **Citations that moved.** The design's "TripOverview ~l.515" is now the `<TripHero>` call; the stamp is its own component after it. `cityOf` in `day-model.ts` is not exported (Task 3 exports it). The `/trips` card and the `/saved` row have no single "city · days" meta line to extend.

## Follow-up: the stamp on `/share/[code]` and `/j/[code]` (not in this plan)

A separate proto and server change, run as its own plan. Nothing above depends on it.

| Message (file)                                                                               | Fields to add                                                                            | Filled by the server when                                                                                      |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `loci.share.ItineraryContent` (`share/share.proto`; last field today `stop_count = 6`)       | `optional google.protobuf.Timestamp finished_at`, `bool every_stop`, `int32 walk_visits` | the shared itinerary is a kept trip that has a `trips.finished_at`; a legacy bookmark has none and stays empty |
| `loci.trip.TripInvitePreview` (`trip/members.proto`; last field today `already_member = 11`) | `optional google.protobuf.Timestamp finished_at`, `bool every_stop`, `int32 walk_visits` | the invited trip has a `trips.finished_at`                                                                     |

Take the next free field numbers and verify them against the tag before writing. The names and meanings are those of `TripDraft.finished_at = 26` and `walk_visits = 27` and `DaysCard.every_stop = 8`, so the three facts mean the same thing on every page. Both reads are public, like `/t/[code]`: the finish date is the one exact date allowed there, and nothing from history (`from_history`) goes out.

Web, once the fields exist and the pin is bumped:

- `src/lib/share/shared-content.ts` (`describeSharedContent` reads `content.itinerary`) and `src/routes/share/[code].tsx`: pass `content.itinerary`'s three fields to `<TripStampLine>`.
- `src/lib/api/trip-members.ts` (`TripInvitePreview` and its mapper near line 87 gain `finishedAt?`, `everyStop?`, `walkVisits?`) and `src/routes/j/[code].tsx`: pass them to `<TripStampLine>`.

`TripStampLine` (Task 10) already takes exactly `finishedAt`, `everyStop` and `visits` and reads the switch itself, so each page is one mapping and one element. With no per-stop tick times on these pages, an Every stop stamp is dated by the finish, which `stampText` already does.
