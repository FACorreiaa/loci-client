// Every "Fix my day" string, verbatim from design §4. Server summaries and `why`
// lines are shown as the server wrote them and never go through here.
import { ABORTED_FALLBACK, EDIT_LIMIT_FALLBACK } from "~/lib/quota-error";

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
  undo: "Undo",
  undone: "Change undone",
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
  abortedFallback: ABORTED_FALLBACK, // controller ruling P1 (2026-12-14), not §4
} as const;
