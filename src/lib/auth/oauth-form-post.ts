/**
 * Apple's half of web sign-in.
 *
 * Google sends the browser back to the callback page with a GET. Apple, when
 * asked for the name or email, always answers with a form POST
 * (`response_mode=form_post`), and the page is a static file that cannot take
 * one: it came back 405 and sign-in stopped there. The Worker turns the POST
 * into the GET the page already reads, for the web popup and for the native
 * apps' browser sign-in alike.
 */

const CALLBACK_PATH = /^\/auth\/oauth\/[^/]+\/callback\/?$/;

/** What the page reads. Apple also sends the name, email and an id token; those stay out of the URL. */
const FIELDS = ["code", "state", "error"] as const;

/** The redirect for a provider's form post, or null when the request is anything else. */
export async function oauthFormPostRedirect(request: Request): Promise<Response | null> {
  if (request.method !== "POST") return null;
  const url = new URL(request.url);
  if (!CALLBACK_PATH.test(url.pathname)) return null;

  const to = new URL(url.pathname, url.origin);
  // A body that is not a form goes on with nothing: the page sends it to sign-in.
  const form = await request.formData().catch(() => null);
  for (const field of FIELDS) {
    const value = form?.get(field);
    if (typeof value === "string" && value) to.searchParams.set(field, value);
  }

  return new Response(null, {
    // 303 makes the browser follow with a GET; 307 would repeat the POST.
    status: 303,
    headers: {
      Location: to.toString(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
