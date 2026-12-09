import { showToast } from "~/lib/toast-store";

/** A finished day or trip is the one moment a tick is worth a toast. */
export function toastForMark(
  res: { tripFinished: boolean; dayFinished: boolean; points: number },
  at: { tripId: string; dayId: string; dayNumber: number },
) {
  if (res.tripFinished) {
    showToast({
      id: `field-trip-${at.tripId}`,
      title: `Trip finished · +${res.points} field score`,
      action: { label: "Field", href: "/field" },
    });
  } else if (res.dayFinished) {
    showToast({
      id: `field-day-${at.dayId}`,
      title: `Day ${at.dayNumber} finished · +${res.points} field score`,
      action: { label: "Field", href: "/field" },
    });
  }
}
