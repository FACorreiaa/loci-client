import { showToast } from "~/lib/toast-store";

const withPoints = (title: string, points: number | undefined) =>
  points && points > 0
    ? { title: `${title} · +${points} field score`, action: { label: "Field", href: "/field" } }
    : { title };

/**
 * The trip half of a finish. When one call also made every stop done, only
 * "Every stop" is said. Raised at most once per trip: the ids replace.
 */
export function toastForFinish(
  res: { tripFinished: boolean; everyStop: boolean; points?: number },
  at: { tripId: string; tripTitle: string; progressOn: boolean },
): boolean {
  if (res.everyStop && at.progressOn && at.tripTitle) {
    showToast({ id: `trip-every-${at.tripId}`, title: `Every stop · ${at.tripTitle}` });
    return true;
  }
  if (res.tripFinished) {
    showToast({ id: `field-trip-${at.tripId}`, ...withPoints("Trip finished", res.points) });
    return true;
  }
  return false;
}

/** A finished day or trip is the one moment a tick is worth a toast. */
export function toastForMark(
  res: { tripFinished: boolean; dayFinished: boolean; points: number; everyStop?: boolean },
  at: {
    tripId: string;
    dayId: string;
    dayNumber: number;
    tripTitle?: string;
    progressOn?: boolean;
  },
): void {
  if (
    toastForFinish(
      { tripFinished: res.tripFinished, everyStop: res.everyStop === true, points: res.points },
      { tripId: at.tripId, tripTitle: at.tripTitle ?? "", progressOn: at.progressOn === true },
    )
  ) {
    return;
  }
  if (res.dayFinished) {
    showToast({
      id: `field-day-${at.dayId}`,
      ...withPoints(`Day ${at.dayNumber} finished`, res.points),
    });
  }
}
