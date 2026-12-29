/** Where to send someone to sign in, so they come back to the page they wanted. */
export function signInPath(wanted: string): string {
  return `/auth?next=${encodeURIComponent(wanted)}`;
}

/** The page someone wanted before signing in. Only ever a page on this site. */
export function returnTo(fallback: string, search = window.location.search): string {
  const next = new URLSearchParams(search).get("next");
  return next && /^\/(?![/\\])/.test(next) ? next : fallback;
}
