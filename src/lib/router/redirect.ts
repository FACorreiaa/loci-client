import { useNavigate } from "@solidjs/router";

/**
 * Redirects on render, replacing the current history entry — what Router 1's
 * `<Navigate href>` did. Router 2 removed the component; its replacement is a
 * `navigate()` call during component setup.
 *
 * Takes a plain string, not an accessor: every redirect in the app has a fixed
 * target, and the call happens once.
 */
export function useRedirect(href: string): void {
  const navigate = useNavigate();
  navigate(href, { replace: true });
}
