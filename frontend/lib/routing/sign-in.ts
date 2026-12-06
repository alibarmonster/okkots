// Where someone goes right after signing in, adapted from jagomoko's
// lib/routing/sign-in.ts. Pure, so every case is tested. jagomoko watches
// its session flip from anonymous to signed in; okkots signs in through
// X/Twitch OAuth, which reloads the page mid-login, so the trigger here is
// Privy's own login `onComplete` event (wired in app/providers.tsx) and its
// `wasAlreadyAuthenticated` flag instead of a session-state diff.
//
//  - A visitor who was already signed in when the page loaded stays put.
//  - A fresh sign-in on the landing page goes to the dashboard.
//  - A fresh sign-in anywhere else (claim page, dashboard) stays: that page
//    asked for the login and still has work to do.
//  - A sign-in without a linked X/Twitch account stays: the dashboard reads
//    that identity and would have nothing to show.

/** Dashboard route a fresh landing-page sign-in lands on. */
export const SIGNED_IN_ROUTE = "/dashboard";

/** Pages a fresh sign-in leaves for the dashboard. */
const REDIRECT_FROM = new Set(["/"]);

export interface SignInEvent {
  /** Privy's flag: the visitor entered the app already authenticated. */
  wasAlreadyAuthenticated: boolean;
  /** Path the visitor was on when the login completed. */
  pathname: string;
  /** Whether the user has the linked X/Twitch identity the dashboard reads. */
  hasIdentity: boolean;
}

/**
 * Route to push after a completed login, or null to stay.
 * @param event What Privy reported plus where the visitor is.
 */
export function signedInRoute(event: SignInEvent): string | null {
  if (event.wasAlreadyAuthenticated || !event.hasIdentity) return null;
  return REDIRECT_FROM.has(event.pathname) ? SIGNED_IN_ROUTE : null;
}
