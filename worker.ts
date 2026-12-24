import { fetchSharedTripMeta, sharedTripImageUrl } from "./src/lib/social/shared-meta";
import { fetchSharedRecapMeta, recapImageUrl, recapSharePath } from "./src/lib/recap/recap";
import { sharedTripUrl } from "./src/lib/social/visibility";
import { oauthFormPostRedirect } from "./src/lib/auth/oauth-form-post";

interface Env {
  ASSETS: Fetcher;
  VITE_CONNECT_BASE_URL?: string;
}

const DEFAULT_API_BASE = "https://api.lociai.fyi";

const escapeAttr = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface OgPayload {
  title: string;
  description: string;
  url: string;
  image: string;
  noindex?: boolean;
}

const shareTitle = (og: OgPayload): string => `${og.title} · Lugarly`;

/** Everything but the <title>, which replaces index.html's own (see fetch). */
function buildMetaHtml(og: OgPayload): string {
  return [
    `<meta name="description" content="${escapeAttr(og.description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Lugarly" />`,
    `<meta property="og:title" content="${escapeAttr(og.title)}" />`,
    `<meta property="og:description" content="${escapeAttr(og.description)}" />`,
    `<meta property="og:url" content="${escapeAttr(og.url)}" />`,
    `<meta property="og:image" content="${escapeAttr(og.image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:image" content="${escapeAttr(og.image)}" />`,
    og.noindex ? `<meta name="robots" content="noindex" />` : "",
  ]
    .filter(Boolean)
    .join("\n    ");
}

async function resolveShareOg(pathname: string, apiBase: string): Promise<OgPayload | null> {
  const tripMatch = pathname.match(/^\/t\/([^/]+)\/?$/);
  if (tripMatch) {
    const code = decodeURIComponent(tripMatch[1]);
    const meta = await fetchSharedTripMeta(apiBase, code);
    return {
      title: meta?.title ?? "A shared trip",
      description:
        meta?.description ?? "A route planned with Lugarly. Open it, then make it yours.",
      url: sharedTripUrl(code),
      image: sharedTripImageUrl(apiBase, code),
    };
  }

  const recapMatch = pathname.match(/^\/r\/([^/]+)\/?$/);
  if (recapMatch) {
    const code = decodeURIComponent(recapMatch[1]);
    const meta = await fetchSharedRecapMeta(apiBase, code);
    return {
      title: meta?.title ?? "A trip recap",
      description: meta?.description ?? "A trip, told in cards. Plan your own with Lugarly.",
      url: `https://lociai.fyi${recapSharePath(code)}`,
      image: meta?.image ?? recapImageUrl(apiBase, code, "og"),
      noindex: true,
    };
  }

  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const apiBase = env.VITE_CONNECT_BASE_URL || DEFAULT_API_BASE;

    const oauth = await oauthFormPostRedirect(request);
    if (oauth) return oauth;

    if (request.method === "GET") {
      const og = await resolveShareOg(url.pathname, apiBase);
      if (og) {
        const indexRes = await env.ASSETS.fetch(new Request(new URL("/index.html", url.origin)));
        const metaHtml = buildMetaHtml(og);
        const title = shareTitle(og);
        return (
          new HTMLRewriter()
            // index.html ships a <title> (the client's head registry needs one
            // there), so rewrite it rather than append a second: a crawler that
            // sees two takes the first, which would be the generic "Loci".
            .on("head > title", {
              element(el) {
                el.setInnerContent(title);
              },
            })
            .on("head", {
              element(head) {
                head.append(metaHtml, { html: true });
              },
            })
            .transform(indexRes)
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
