import { useRedirect } from "~/lib/router/redirect";

/** Saved itineraries were folded into /saved. See favorites/index.tsx. */
export default function BookmarksRedirect() {
  useRedirect("/saved?view=itineraries");
  return null;
}
