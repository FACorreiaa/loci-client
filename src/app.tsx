import { useLocation } from "@solidjs/router";
import { Router } from "./routes";
import { createMemo, Show, Loading } from "solid-js";
import type { JSX } from "@solidjs/web";
import { hasOwnSocialImage, isChromeless } from "~/lib/chromeless-routes";
import { Meta } from "@solidjs/meta";
import Nav from "~/components/Nav";
import Footer from "~/components/Footer";
import PWAInstall from "~/components/PWAInstall";
import { GlobalErrorBoundary } from "~/components/GlobalErrorBoundary";
import PageLoading from "~/components/PageLoading";
import "./app.css";
import { QueryClientProvider } from "@tanstack/solid-query";
// @ts-ignore - Context type
import { AuthProvider } from "~/contexts/AuthContext";
import { ThemeProvider } from "~/contexts/ThemeContext";
import { LanguageProvider } from "~/contexts/LanguageContext";
import { LocaleProvider } from "~/contexts/LocaleContext";
// @ts-ignore - Context type
import { LocationProvider } from "~/contexts/LocationContext";
import { queryClient } from "~/lib/query-client";
import PageBackground from "./components/PageBackground";
import ProfilePreferencesSync from "~/components/ProfilePreferencesSync";
import ThemeMetaSync from "~/components/ThemeMetaSync";
import UpgradePrompt from "~/components/UpgradePrompt";
import Toaster from "~/components/toast/Toaster";
import RunWatcher from "~/components/runs/RunWatcher";
import DeviceCopyReconciler from "~/components/trip/DeviceCopyReconciler";
import { AssistantMount } from "~/components/assistant/AssistantMount";

const CARD = "https://lociai.fyi/images/brand/og-image.png";
const CARD_ALT =
  "Loci — explore cities with friends. Plan a trip in one sentence, walk it " +
  "and collect the places you've really been.";

/**
 * The parts of the social card that are the same on every page.
 *
 * Only the invariant ones, deliberately. When the app was server-rendered, a
 * tag declared both here and by a route shipped as a genuine duplicate in the
 * HTML crawlers read: two og:title, two og:description and two og:url on every
 * public page, and crawlers pick between duplicates inconsistently. @solidjs/meta
 * 2 now dedupes by name/property (last one wins), but one owner per tag is
 * still the rule, so nothing depends on which declaration renders last.
 *
 * Title, description and URL therefore stay with the routes, which have the
 * specific copy for them. A route that declares none still gets a complete
 * card: the image and card type come from here, and crawlers fall back to
 * <title> for the headline.
 */
function SocialDefaults() {
  return (
    <>
      <Meta property="og:type" content="website" />
      <Meta property="og:site_name" content="Loci" />
      {/* summary_large_image is what makes the 1200x630 card render full-width
          rather than as a small square thumbnail beside the text. */}
      <Meta name="twitter:card" content="summary_large_image" />
      <Meta name="twitter:site" content="@loci" />
      <Meta name="twitter:creator" content="@loci" />
    </>
  );
}

/**
 * The brand card, for every page that has no image of its own. Lives in the
 * Router root because whether a page has its own image depends on the path
 * (see hasOwnSocialImage): image tags are not merged, so a page's own image
 * after this one would lose to it in a crawler.
 */
function DefaultSocialImage() {
  return (
    <>
      <Meta property="og:image" content={CARD} />
      <Meta property="og:image:width" content="1200" />
      <Meta property="og:image:height" content="630" />
      <Meta property="og:image:type" content="image/png" />
      <Meta property="og:image:alt" content={CARD_ALT} />
      <Meta name="twitter:image" content={CARD} />
      <Meta name="twitter:image:alt" content={CARD_ALT} />
    </>
  );
}

/**
 * The router's root layout: always mounted, receives the matched route as
 * children. Router 2 takes it as the provider's render-prop child.
 */
function RootLayout(props: { children: JSX.Element }) {
  const location = useLocation();
  // O(1) and only recomputed on navigation.
  const bare = createMemo(() => isChromeless(location.pathname));
  return (
    <AuthProvider>
      <Show when={!hasOwnSocialImage(location.pathname)}>
        <DefaultSocialImage />
      </Show>
      <ProfilePreferencesSync />
      <LocaleProvider>
        <LocationProvider>
          <div class="min-h-screen flex flex-col relative overflow-hidden transition-colors">
            {/* Paints the parchment texture the globe replaces. */}
            <Show when={!bare()}>
              <PageBackground />
            </Show>

            <div class="relative z-10 flex flex-col min-h-screen">
              <Show when={!bare()}>
                <Nav />
              </Show>
              {/* pb-20 clears the mobile bottom bar, which a
                chromeless route doesn't render. */}
              <main class={bare() ? "relative flex-grow" : "relative flex-grow pb-20 md:pb-0"}>
                {/* h-dvh, not min-h-screen: an unbounded-height
                  parent makes the map's ResizeObserver measure
                  0 or grow without limit. A full-bleed WebGL
                  canvas needs an exact viewport height. */}
                <div class={bare() ? "relative h-dvh" : "relative min-h-screen"}>
                  {/* No `on` prop, on purpose: a navigation holds the current
                    page until the next route is ready (what Router 1's
                    transitions did), and the fallback shows only on first load. */}
                  <Loading fallback={<PageLoading />}>{props.children}</Loading>
                </div>
              </main>
              {/* Both float and both are dialog-ish, so they would
                collide with the globe's drawer focus order. */}
              <Show when={!bare()}>
                <Footer />
                <PWAInstall />
                <UpgradePrompt />
                <AssistantMount />
              </Show>
              {/* Outside the bare() guard: a chromeless page
                (e.g. the map) still hears a background search
                finish. */}
              <Toaster />
              <RunWatcher />
              <DeviceCopyReconciler />
            </div>
          </div>
        </LocationProvider>
      </LocaleProvider>
    </AuthProvider>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SocialDefaults />
      <ThemeProvider>
        <ThemeMetaSync />
        <LanguageProvider>
          <GlobalErrorBoundary>
            <Router>{(props) => <RootLayout>{props.children}</RootLayout>}</Router>
          </GlobalErrorBoundary>
        </LanguageProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
