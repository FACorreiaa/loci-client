import { lazyChunk } from "~/lib/lazyChunk";

/**
 * The live day screen on fixture data, with faked saves.
 *
 * A development page. It sits outside `src/routes`, and `routes.ts` lists it
 * only in dev or when built with VITE_LIVE_DAY_PREVIEW=1, so a production
 * build has neither the page nor its fixture.
 */
const Preview = lazyChunk(() => import("~/components/liveday/preview/LiveDayPreview"));

export default function LiveDayPreviewPage() {
  return <Preview />;
}
