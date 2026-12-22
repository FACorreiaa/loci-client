import { Show } from "solid-js";
import { Title, Meta } from "@solidjs/meta";
import { useNavigate, useParams } from "@solidjs/router";
import { CopyPlus, Loader2 } from "~/ui/icons";
import SharedTripView from "~/components/social/SharedTripView";
import { Button } from "~/ui/button";
import { useAuth } from "~/contexts/AuthContext";
import { useCopyTrip, useSharedTrip } from "~/lib/api/trips";
import { sharedTripImageUrl } from "~/lib/social/shared-meta";
import { sharedTripPath, sharedTripUrl } from "~/lib/social/visibility";

const API_BASE_URL = import.meta.env.VITE_CONNECT_BASE_URL || "http://localhost:8000";
const DEFAULT_DESCRIPTION = "A route planned with Lugarly. Open it, then make it yours.";

/**
 * A trip opened by its share link. Works signed out: reading is free, and
 * "Copy to my trips" is the moment we ask someone to sign in.
 * Link-preview crawlers get server-injected OG tags from worker.ts.
 */
export default function SharedTripPage() {
  const params = useParams<{ code: string }>();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const tripQuery = useSharedTrip(() => params.code);
  const copy = useCopyTrip();
  // Guarded: `.data` suspends while pending.
  const trip = () => (tripQuery.isSuccess ? tripQuery.data : undefined);

  const title = () => trip()?.title ?? "A shared trip";
  const description = DEFAULT_DESCRIPTION;
  // Drawn by the API from the same signed-out view this page shows: the
  // trip's name, its length, how many stops were found on a real map, and
  // the route.
  const image = () => sharedTripImageUrl(API_BASE_URL, params.code);

  const copyTrip = () => {
    if (!isAuthenticated()) {
      navigate(`/auth/signin?returnTo=${encodeURIComponent(sharedTripPath(params.code))}`);
      return;
    }
    copy
      .mutate({ shareCode: params.code })
      .then((id) => {
        navigate(`/trips/${id}`);
      })
      .catch(() => {
        /* shown through copy.isError */
      });
  };

  return (
    <main class="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <Title>{`${title()} · Lugarly`}</Title>
      <Meta name="description" content={description} />
      <Meta property="og:title" content={title()} />
      <Meta property="og:description" content={description} />
      <Meta property="og:url" content={sharedTripUrl(params.code)} />
      <Meta property="og:image" content={image()} />
      <Meta property="og:image:width" content="1200" />
      <Meta property="og:image:height" content="630" />
      <Meta name="twitter:card" content="summary_large_image" />
      <Meta name="twitter:image" content={image()} />
      <Meta name="robots" content="noindex" />

      <Show when={tripQuery.isLoading}>
        <div class="grid place-items-center py-24 text-muted-foreground">
          <Loader2 class="h-6 w-6 animate-spin" aria-label="Loading trip" />
        </div>
      </Show>

      <Show when={tripQuery.isError}>
        <section class="loci-card mx-auto max-w-lg p-8 text-center">
          <h1 class="text-2xl">This trip isn't shared any more</h1>
          <p class="mt-2 text-muted-foreground">
            The link may have been turned off, or the trip made private.
          </p>
          <Button as="a" href="/" class="mt-6">
            Plan your own trip
          </Button>
        </section>
      </Show>

      <Show when={trip()}>
        {(shared) => (
          <SharedTripView
            trip={shared()}
            actions={
              <>
                <Button class="gap-1.5" disabled={copy.isPending} onClick={copyTrip}>
                  <CopyPlus class="h-4 w-4" aria-hidden="true" />
                  {copy.isPending ? "Copying…" : "Copy to my trips"}
                </Button>
                <Show when={copy.isError}>
                  <span class="text-sm text-destructive" role="alert">
                    Couldn't copy it. Try again.
                  </span>
                </Show>
              </>
            }
          />
        )}
      </Show>
    </main>
  );
}
