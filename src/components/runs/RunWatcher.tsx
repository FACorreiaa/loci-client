// Watches every run in the registry. When one ends while you are on some
// other page, it says so, with a way back. It also settles runs a reload
// interrupted, by resuming them or asking the server how they ended.
import { createEffect, onSettled, untrack } from "solid-js";
import { useLocation, useNavigate } from "@solidjs/router";
import {
  clearActiveSession,
  liveRuns,
  readActiveSessions,
  removeRun,
  type LiveStream,
} from "~/lib/streaming/live-stream-store";
import { resumeAllLive } from "~/lib/streaming/resume-live";
import { readCompletedSession } from "~/lib/streaming/restore-session";
import { getRunStatuses } from "~/lib/api/llm";
import { dismissToast, showToast } from "~/lib/toast-store";
import { isOnRunPage, orphanedRunIds, pushOutcome, runToast } from "~/lib/runs/watcher-rules";
import { useAuth } from "~/contexts/AuthContext";
import { getNotificationPermission } from "~/lib/notification-prefs";
import { enablePush, getVapidKey, refreshPushRegistration } from "~/lib/push/push-client";
import { readDismissedAt, rememberDismissed, shouldOfferPush } from "~/lib/push/prompt-rules";

// Offered at most once per page load, regardless of how many runs finish or
// how many times RunWatcher's effects re-run — a module-level flag so it
// survives across the checks below rather than being scoped to one of them.
let pushOffered = false;

/** A message the service worker relays from a push event it handled. */
interface LociPushPayload {
  sessionId: string;
  status: string;
  url: string;
  cityName: string;
}

// Offer to enable push the moment someone navigates away from a search
// that is still running — the point at which "ping me when it's ready"
// is most obviously useful. Compares the route just left, not the one just
// entered, so this fires on the transition out of a run's own page.
const offerPush = async (run: Pick<LiveStream, "city">) => {
  if (pushOffered) return;
  // Reserved synchronously, before the await below: two navigations racing
  // through this same tick must not both pass the check above and both go
  // on to show (or register) the offer.
  pushOffered = true;
  const offer = shouldOfferPush({
    permission: getNotificationPermission(),
    hasKey: Boolean(await getVapidKey()),
    dismissedAt: readDismissedAt(),
    now: Date.now(),
  });
  if (!offer) return;
  showToast({
    id: "push-offer",
    title: `Searching ${run.city || "for you"}… Want a ping when it's ready?`,
    // enablePush() is called synchronously inside the click handler so the
    // browser still counts Notification.requestPermission() as
    // user-initiated; only its result is handled later.
    action: {
      label: "Allow",
      run: () => {
        void enablePush().then((result) => {
          const outcome = pushOutcome(result);
          if (outcome === "refresh") void refreshPushRegistration();
          else if (outcome) showToast(outcome);
        });
      },
    },
    secondary: {
      label: "Not now",
      run: () => {
        rememberDismissed();
        dismissToast("push-offer");
      },
    },
  });
};

const finishedHere = (id: string) => readCompletedSession(id) !== null;

/** A run that has ended, as plain values: what the toast needs to say so. */
interface EndedRun {
  sessionId: string;
  phase: "complete" | "error";
  city: string;
  url: string;
  query?: string;
  hostPath?: string;
}

/** The page somebody is on, as the router reports it. */
interface Here {
  pathname: string;
  search: string;
}

export default function RunWatcher() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const announced = new Set<string>();

  /**
   * Say once that a run ended, unless you are looking at it. Runs that only
   * the server or the service worker told us about come through here
   * directly: they are NOT added to liveRuns, because a finished entry with
   * no data there is what result pages bind to, and Open then showed a blank
   * page. Left out, the page falls through to its stored copy or the server.
   */
  const toast = (run: EndedRun, here: Here) => {
    const { sessionId } = run;
    if (announced.has(sessionId)) return;
    announced.add(sessionId);
    clearActiveSession(sessionId);
    if (isOnRunPage(here.pathname, here.search, run.url, sessionId, run.hostPath)) return;
    showToast(
      runToast(run, (href) => {
        // A retry is a new run; the failed one has nothing left to show.
        removeRun(sessionId);
        navigate(href);
      }),
    );
  };

  /** Where you are now. Read when called, so only from outside an effect callback. */
  const here = (): Here => ({ pathname: location.pathname, search: location.search });

  // Effect callbacks must not read the store or the router, so each compute
  // below hands its callback plain copies of what it needs.
  createEffect(
    () => {
      const ended: EndedRun[] = [];
      for (const run of Object.values(liveRuns)) {
        if (run.phase !== "complete" && run.phase !== "error") continue;
        ended.push({
          sessionId: run.sessionId,
          phase: run.phase,
          city: run.city,
          url: run.url,
          query: run.query,
          hostPath: run.hostPath,
        });
      }
      // Untracked on purpose: a run is announced against the page you are on
      // when it ends. Navigating later must not run this again.
      return { ended, at: untrack(here) };
    },
    ({ ended, at }) => {
      for (const run of ended) toast(run, at);
    },
  );

  createEffect(
    () => ({
      pathname: location.pathname,
      search: location.search,
      // Untracked on purpose: this runs on navigation, and only needs the
      // searches that were still going at that moment.
      running: untrack(() =>
        Object.values(liveRuns)
          .filter((run) => run.phase === "connecting" || run.phase === "streaming")
          .map((run) => ({
            sessionId: run.sessionId,
            city: run.city,
            url: run.url,
            hostPath: run.hostPath,
          })),
      ),
    }),
    (current, previous) => {
      if (!previous || pushOffered) return;
      const leavingRun = current.running.find((run) =>
        isOnRunPage(previous.pathname, previous.search, run.url, run.sessionId, run.hostPath),
      );
      if (leavingRun) void offerPush(leavingRun);
    },
  );

  // The service worker (Task 16) posts one of these when a push arrives
  // while this tab is open. It is toasted directly, deduped by `announced`
  // against this tab's own completion of the same run. A push carries no
  // query, so Retry only knows one if this tab is running that search.
  const handlePushMessage = (e: MessageEvent) => {
    const payload = (e.data as { lociPush?: LociPushPayload } | undefined)?.lociPush;
    if (!payload?.sessionId) return;
    const known = liveRuns[payload.sessionId];
    toast(
      {
        sessionId: payload.sessionId,
        phase: payload.status === "done" ? "complete" : "error",
        url: payload.url,
        city: payload.cityName,
        query: known?.query,
        hostPath: known?.hostPath,
      },
      here(),
    );
  };

  // Re-subscribe + re-register this device whenever the session goes from
  // signed-out to signed-in: on sign-in, and also on first load when the
  // stored session is already valid (`wasSignedIn` is undefined then). Not on
  // every render. A device that already granted permission should keep
  // receiving pushes without being asked again.
  createEffect(
    () => isAuthenticated(),
    (signedIn, wasSignedIn) => {
      if (signedIn && !wasSignedIn) void refreshPushRegistration();
    },
  );

  // Runs once, after the first render has settled. The callback itself stays
  // synchronous (the resume-orphans work below is a fire-and-forget async
  // task, not an awaited body), because what it returns has to be the
  // cleanup function and not a promise.
  onSettled(() => {
    void (async () => {
      // Read before anything settles: the envelope is the only place a
      // reloaded run's original query survives, and Retry needs it.
      const envelopes = new Map(readActiveSessions().map((e) => [e.sessionId, e]));
      // A run this tab saw finish was announced then; its envelope is stale.
      for (const id of envelopes.keys()) if (finishedHere(id)) clearActiveSession(id);
      const resumed = new Set(resumeAllLive());
      const orphaned = orphanedRunIds([...envelopes.keys()], resumed, finishedHere);
      if (orphaned.length === 0) return;
      try {
        for (const info of await getRunStatuses(orphaned)) {
          if (info.status === "running") continue;
          toast(
            {
              sessionId: info.sessionId,
              phase: info.status === "done" ? "complete" : "error",
              url: info.url,
              city: info.cityName,
              query: envelopes.get(info.sessionId)?.query,
            },
            here(),
          );
        }
      } catch {
        /* signed out or offline: the pages still restore on their own */
      }
    })();

    if (!("serviceWorker" in navigator)) return undefined;
    navigator.serviceWorker.addEventListener("message", handlePushMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handlePushMessage);
    };
  });

  return null;
}
