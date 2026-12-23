/**
 * True when the page was opened from the iOS app, which adds `?from=app` to
 * every link it opens on the web. A page opened that way shows no pricing,
 * upgrade or plans link (App Store guideline 3.1.1); text that names Pro stays.
 */
export function openedFromApp(search: string): boolean {
  return new URLSearchParams(search).get("from") === "app";
}
