import { useLinkState, useLocation } from "@solidjs/router";
import ProPlanBadge from "~/components/ProPlanBadge";
import { LociLogo, LociMark } from "~/components/brand/Logo";
import {
  Bookmark,
  CalendarDays,
  ChevronDown,
  Clock3,
  Compass,
  LogOut,
  Map,
  MapPin,
  Menu,
  MessageCircle,
  NotebookPen,
  GitCompare,
  Plug,
  Settings,
  Sparkles,
  User,
  UserPlus,
  Users,
  UtensilsCrossed,
  X,
} from "~/ui/icons";
import { createSignal, For, Show, onFlush } from "solid-js";
import { Dynamic } from "@solidjs/web";
import { useAuth } from "~/contexts/AuthContext";
import { openedFromApp } from "~/lib/from-app";
import ThemeSelector from "~/components/ThemeSelector";
import { Button } from "~/ui/button";
import { handleLinkPreload } from "~/lib/preload";
import FriendRequestBadge from "~/components/social/FriendRequestBadge";
import ReportTimezone from "~/components/field/ReportTimezone";
import { createLongPress } from "~/lib/assistant/long-press";
import { openAssistant } from "~/lib/assistant/open-state";

const ASK_LINK = "/chat";
// A tap on Ask Loci opens the chat. Holding it opens the assistant, here and now.
const askHold = createLongPress(() => openAssistant("hold"));
const holdFor = (href: string) => (href === ASK_LINK ? { ...askHold, draggable: false } : {});
// iOS would otherwise answer a hold on a link with its own preview and selection.
const holdClass = (href: string) =>
  href === ASK_LINK ? "select-none touch-manipulation [-webkit-touch-callout:none]" : "";

const publicItems = [
  // A public surface, and the one page here meant to be found from outside.
  { name: "City Packs", href: "/packs" },
  // Readable signed out, like the packs; posting needs an account.
  { name: "Boards", href: "/boards" },
  { name: "How it works", href: "/features" },
  { name: "About", href: "/about" },
  { name: "Pricing", href: "/pricing" },
];

// Opened from the iOS app (`?from=app`): no link to web pricing (App Store 3.1.1).
const appSafePublicItems = publicItems.filter((item) => item.href !== "/pricing");

const journeyItems = [
  { name: "Discover", href: "/discover", icon: Compass },
  { name: "Compare", href: "/compare", icon: GitCompare },
  { name: "Local food", href: "/gastronomy", icon: UtensilsCrossed },
  { name: "Nearby", href: "/nearme", icon: MapPin },
  { name: "Trips", href: "/trips", icon: Map },
  { name: "Calendar", href: "/calendar", icon: CalendarDays },
  { name: "Ask Loci", href: "/chat", icon: MessageCircle },
];

// The mobile bar is five columns. Compare and Local food are reached from the
// dashboard shortcuts there instead.
const mobileJourneyItems = journeyItems.filter(
  (item) => item.href !== "/compare" && item.href !== "/gastronomy",
);

const accountItems = [
  { name: "People", href: "/friends", icon: UserPlus },
  { name: "Field", href: "/field", icon: NotebookPen },
  { name: "Contribute", href: "/contribute", icon: Users },
  { name: "Saved", href: "/saved", icon: Bookmark },
  { name: "Recents", href: "/recents", icon: Clock3 },
  { name: "Travel profiles", href: "/profiles", icon: User },
  { name: "Settings", href: "/settings", icon: Settings },
];

function ConnectAgentCta(props: { onClick?: () => void; class?: string }) {
  return (
    <a
      href="/mcp"
      onClick={() => props.onClick?.()}
      onMouseEnter={() => handleLinkPreload("/mcp")}
      class={`flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-sm font-semibold text-foreground transition-colors hover:border-accent hover:bg-accent/20 ${props.class ?? ""}`}
    >
      <span class="rounded-full bg-accent px-1.5 py-0.5 font-coord text-[9px] font-bold uppercase tracking-[0.12em] text-accent-foreground">
        New
      </span>
      <Plug class="h-4 w-4 text-accent" />
      Connect your agent
    </a>
  );
}

/** The desktop bar's agent link: an icon, so the seven journey links keep one line. */
function ConnectAgentIcon() {
  return (
    <a
      href="/mcp"
      onMouseEnter={() => handleLinkPreload("/mcp")}
      class="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-accent/40 bg-accent/10 text-accent transition-colors hover:border-accent hover:bg-accent/20"
      title="Connect your agent"
      aria-label="Connect your agent"
    >
      <Plug class="h-4 w-4" aria-hidden="true" />
    </a>
  );
}

export default function Nav() {
  const { isAuthenticated, user, logout, isLoading } = useAuth();
  const location = useLocation();
  const shownPublicItems = () =>
    openedFromApp(location.search) ? appSafePublicItems : publicItems;
  const [mobileOpen, setMobileOpen] = createSignal(false);
  const [accountOpen, setAccountOpen] = createSignal(false);

  // Both run from a link's click, in the same frame as the navigation it
  // starts. On their own flush the menu closes at once; written directly, the
  // close would be held until the new page has loaded.
  const closeAccount = () => {
    onFlush(() => {
      setAccountOpen(false);
    });
  };
  const closeMobile = () => {
    onFlush(() => {
      setMobileOpen(false);
    });
  };

  const accountName = () => user()?.display_name || user()?.username || "Traveler";
  const initials = () =>
    (user()?.display_name || user()?.username || user()?.email || "Traveler")
      .slice(0, 1)
      .toUpperCase();

  return (
    <>
      <ReportTimezone />
      <nav class="sticky top-0 z-50 island-nav">
        <div class="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 sm:px-6 lg:px-8">
          <a href="/" class="group flex shrink-0 items-center" aria-label="Loci home">
            <LociMark class="h-8 w-auto sm:hidden" />
            <LociLogo class="hidden h-8 w-auto text-foreground sm:block" />
          </a>

          {/* The links render on the server and on first paint. Gating them on
              the auth round trip shipped HTML with a logo and nothing else, so
              crawlers saw no site navigation and the row popped in on every
              public page. Public items are the default; the journey items swap
              in once `isAuthenticated()` settles. Only the account cluster on
              the right waits, and it reserves its width while it does. */}
          <div class="hidden flex-1 items-center justify-center gap-1 md:flex">
            <For each={isAuthenticated() ? journeyItems : shownPublicItems()}>
              {(item) => {
                const Icon = "icon" in item ? (item.icon as typeof Compass) : undefined;
                // Router 2 dropped <A activeClass>; useLinkState().active is the
                // same prefix match <A> applied (the root link is exact-only).
                const link = useLinkState(() => item.href);
                return (
                  <a
                    {...holdFor(item.href)}
                    href={item.href}
                    title={Icon ? item.name : undefined}
                    onMouseEnter={() => handleLinkPreload(item.href)}
                    class={[
                      `jb-tab flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground ${holdClass(item.href)}`,
                      { "jb-tab-active": link.active() },
                    ]}
                  >
                    {/* Seven links do not fit a small laptop with both: icons
                        alone on a tablet, names alone up to xl, then both. */}
                    <Show when={Icon} fallback={item.name}>
                      <Dynamic component={Icon} class="h-4 w-4 lg:hidden xl:block" />
                      <span class="sr-only lg:not-sr-only lg:whitespace-nowrap">{item.name}</span>
                    </Show>
                  </a>
                );
              }}
            </For>
          </div>

          <div class="ml-auto hidden items-center gap-2 md:flex">
            <ConnectAgentIcon />
            <ThemeSelector />
            <Show
              when={!isLoading()}
              fallback={<span class="inline-block h-10 w-56" aria-hidden="true" />}
            >
              <Show
                when={isAuthenticated()}
                fallback={
                  <>
                    <a href="/auth/signin" class="px-3 py-2 text-sm font-semibold text-foreground">
                      Sign in
                    </a>
                    <a href="/auth/signup">
                      <Button class="gap-2 rounded-lg">
                        <Sparkles class="h-4 w-4" />
                        Start exploring
                      </Button>
                    </a>
                  </>
                }
              >
                <ProPlanBadge size="sm" />
                <div class="relative">
                  <button
                    type="button"
                    onClick={() => setAccountOpen((open) => !open)}
                    class="flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1.5 text-sm font-semibold hover:border-accent"
                    aria-expanded={accountOpen() ? "true" : "false"}
                    aria-label={`Account menu, ${accountName()}`}
                  >
                    <span class="grid h-8 w-8 place-items-center rounded-full bg-secondary text-xs text-secondary-foreground">
                      {initials()}
                    </span>
                    <ChevronDown class="h-4 w-4 text-muted-foreground" />
                  </button>
                  <Show when={accountOpen()}>
                    <div class="absolute right-0 top-full mt-2 w-60 rounded-xl border border-border bg-popover p-2 shadow-xl">
                      <p class="truncate px-3 pt-1 text-sm font-semibold text-foreground">
                        {accountName()}
                      </p>
                      <p class="px-3 pb-2 pt-1 font-coord text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                        Your field kit
                      </p>
                      <For each={accountItems}>
                        {(item) => (
                          <a
                            href={item.href}
                            onClick={closeAccount}
                            class="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
                          >
                            <Dynamic component={item.icon} class="h-4 w-4" />
                            {item.name}
                            <Show when={item.href === "/friends"}>
                              <FriendRequestBadge />
                            </Show>
                          </a>
                        )}
                      </For>
                      <div class="my-2 border-t border-border" />
                      <button
                        type="button"
                        onClick={() => void logout()}
                        class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-destructive hover:bg-destructive/10"
                      >
                        <LogOut class="h-4 w-4" />
                        Sign out
                      </button>
                    </div>
                  </Show>
                </div>
              </Show>
            </Show>
          </div>

          <button
            type="button"
            class="ml-auto grid h-10 w-10 place-items-center rounded-lg border border-border md:hidden"
            onClick={() => setMobileOpen((open) => !open)}
            aria-label={mobileOpen() ? "Close navigation" : "Open navigation"}
          >
            {mobileOpen() ? <X class="h-5 w-5" /> : <Menu class="h-5 w-5" />}
          </button>
        </div>

        <Show when={mobileOpen()}>
          <div class="border-t border-border bg-background px-4 py-4 md:hidden">
            <div class="grid gap-1">
              <For each={isAuthenticated() ? accountItems : shownPublicItems()}>
                {(item) => {
                  const Icon = "icon" in item ? (item.icon as typeof Compass) : undefined;
                  return (
                    <a
                      href={item.href}
                      onClick={closeMobile}
                      class="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium text-foreground hover:bg-secondary"
                    >
                      <Show when={Icon}>
                        <Dynamic component={Icon} class="h-4 w-4" />
                      </Show>
                      {item.name}
                      <Show when={item.href === "/friends"}>
                        <FriendRequestBadge />
                      </Show>
                    </a>
                  );
                }}
              </For>
              <ConnectAgentCta onClick={closeMobile} class="mt-1 justify-center px-3 py-3" />
              <div class="mt-3 flex items-center justify-between border-t border-border pt-3">
                <ThemeSelector />
                <Show when={!isAuthenticated()}>
                  <a href="/auth/signup" onClick={closeMobile}>
                    <Button>Start exploring</Button>
                  </a>
                </Show>
              </div>
            </div>
          </div>
        </Show>
      </nav>

      <Show when={isAuthenticated() && !isLoading()}>
        <nav class="fixed inset-x-3 bottom-3 z-50 grid grid-cols-5 rounded-2xl border border-border bg-background/95 p-1.5 shadow-xl backdrop-blur md:hidden">
          <For each={mobileJourneyItems}>
            {(item) => {
              const Icon = item.icon;
              const active = () => location.pathname.startsWith(item.href);
              return (
                <a
                  {...holdFor(item.href)}
                  href={item.href}
                  class={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-semibold transition-colors ${holdClass(item.href)} ${active() ? "bg-secondary text-foreground" : "text-muted-foreground"}`}
                >
                  <Icon class="h-4 w-4" />
                  {item.name === "Ask Loci" ? "Ask" : item.name}
                </a>
              );
            }}
          </For>
        </nav>
      </Show>
    </>
  );
}
