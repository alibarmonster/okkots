// Post-sign-in redirect: a fresh landing-page sign-in with a linked X/Twitch
// account goes to /dashboard; everything else stays where it is.
import { describe, expect, it } from "vitest";

import { signedInRoute } from "../lib/routing/sign-in";

const fresh = { wasAlreadyAuthenticated: false, pathname: "/", hasIdentity: true };

describe("signedInRoute", () => {
  it("sends a fresh landing-page sign-in to the dashboard", () => {
    expect(signedInRoute(fresh)).toBe("/dashboard");
  });

  it("leaves a visitor who was already signed in on the page", () => {
    expect(signedInRoute({ ...fresh, wasAlreadyAuthenticated: true })).toBeNull();
  });

  it("keeps a claim-page sign-in on the claim page", () => {
    expect(signedInRoute({ ...fresh, pathname: "/claim/0xabc" })).toBeNull();
  });

  it("does not bounce a dashboard sign-in back to the dashboard", () => {
    expect(signedInRoute({ ...fresh, pathname: "/dashboard" })).toBeNull();
  });

  it("stays put when the login has no X/Twitch identity", () => {
    expect(signedInRoute({ ...fresh, hasIdentity: false })).toBeNull();
  });
});
