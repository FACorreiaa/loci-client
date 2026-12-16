import { lazyChunk } from "~/lib/lazyChunk";

/**
 * The place hero on fixture places (Lisbon and Rome from production, the rest
 * made up to cover the fallback states).
 *
 * A development page. It sits outside `src/routes`, and `routes.ts` lists it
 * only in dev or when built with VITE_LIVE_DAY_PREVIEW=1, so a production
 * build has neither the page nor its fixtures.
 */
const Preview = lazyChunk(() => import("~/components/features/Dashboard/preview/PlaceHeroPreview"));

export default function PlaceHeroPreviewPage() {
  return <Preview />;
}
