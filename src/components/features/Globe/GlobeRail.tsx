import { For } from "solid-js";
import { useLinkState } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { Clock3, Globe2, LogOut, Map as MapIcon, Settings, User } from "~/ui/icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/ui/tooltip";
import { useAuth } from "~/contexts/AuthContext";

const RAIL = [
  { href: "/globe", label: "Global view", icon: Globe2 },
  { href: "/trips", label: "Trips", icon: MapIcon },
  { href: "/recents", label: "Recents", icon: Clock3 },
  { href: "/profile", label: "Profile", icon: User },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/**
 * A rail item: an exact-match link styled while its page is open.
 *
 * Router 2 decorates only anchors the compiler sees (`data-active`,
 * `aria-current`); this one is rendered by Kobalte through `as="a"`, so its
 * state is read with useLinkState instead. `end` keeps the exact match that
 * `<A end>` gave.
 */
function RailLink(props: { href: string; label: string; class: string; children: JSX.Element }) {
  const link = useLinkState(() => props.href, { end: true });
  return (
    <TooltipTrigger
      as="a"
      href={props.href}
      aria-label={props.label}
      aria-current={link.current() ? "page" : undefined}
      class={[props.class, { "bg-primary/15 text-foreground": link.active() }]}
    >
      {props.children}
    </TooltipTrigger>
  );
}

/**
 * Icon rail for the chromeless globe route, which renders no Nav.
 *
 * Every item carries both an aria-label and a visible tooltip: an icon-only
 * link with no accessible name is a straight axe failure, and the a11y bar
 * here is 1.0.
 */
export default function GlobeRail() {
  const auth = useAuth();

  const item =
    "inline-flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground " +
    "transition-colors hover:bg-muted hover:text-foreground " +
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

  return (
    <nav
      aria-label="Global view"
      class="island-panel fixed left-4 top-1/2 z-30 hidden -translate-y-1/2 rounded-2xl p-1.5 md:block"
    >
      <ul class="flex flex-col items-center gap-1">
        <For each={RAIL}>
          {(entry) => (
            <li>
              <Tooltip placement="right">
                <RailLink href={entry.href} label={entry.label} class={item}>
                  <entry.icon class="h-5 w-5" aria-hidden="true" />
                </RailLink>
                <TooltipContent>{entry.label}</TooltipContent>
              </Tooltip>
            </li>
          )}
        </For>

        {/* Separated so sign-out is not announced as part of the link list. */}
        <li aria-hidden="true" class="my-1 h-px w-6 bg-border" />

        <li>
          <Tooltip placement="right">
            <TooltipTrigger
              as="button"
              type="button"
              aria-label="Sign out"
              class={item}
              onClick={() => auth.logout?.()}
            >
              <LogOut class="h-5 w-5" aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent>Sign out</TooltipContent>
          </Tooltip>
        </li>
      </ul>
    </nav>
  );
}
