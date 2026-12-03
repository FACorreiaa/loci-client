import { lazyChunk } from "~/lib/lazyChunk";

/**
 * The live day screen on fixture data, with faked saves.
 *
 * A development page: a production build leaves it out unless it is built
 * with VITE_LIVE_DAY_PREVIEW=1, so the screen (its own chunk) and the fixture
 * are not shipped to anyone before a real page hosts it.
 */
const enabled = import.meta.env.DEV || import.meta.env.VITE_LIVE_DAY_PREVIEW === "1";

const Preview = enabled
  ? lazyChunk(() => import("~/components/liveday/preview/LiveDayPreview"))
  : undefined;

export default function LiveDayPreviewPage() {
  return (
    <>
      {Preview ? (
        <Preview />
      ) : (
        <p class="p-8 text-sm text-muted-foreground">This page is not available.</p>
      )}
    </>
  );
}
