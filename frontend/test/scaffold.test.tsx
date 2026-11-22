// Scaffold smoke test: proves the App Router root layout and home page exist
// and render before any feature lands.
import { render, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The layout's google fonts need the Next build pipeline; under vitest they
// are stubbed to the CSS variables the shell strings onto <html>.
vi.mock("next/font/google", () => {
  const face = (variable: string) => ({ variable, style: {} });
  return {
    Source_Sans_3: () => face("--font-source-sans"),
    Playfair_Display: () => face("--font-playfair"),
    Fira_Code: () => face("--font-fira-code"),
  };
});

import Layout from "../app/layout";
import Page from "../app/page";

// The landing page draws on canvases and runs render loops; jsdom has neither,
// so the drawing effects bail and the page renders as its DOM shell.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const inertObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal("ResizeObserver", inertObserver);
  vi.stubGlobal("IntersectionObserver", inertObserver);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  // jsdom ships no matchMedia; a never-matching query list is enough to render.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    })),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("scaffold", () => {
  it("renders the home page with a heading", () => {
    render(<Page />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Gift a stock. Not a tip." }),
    ).toBeDefined();
  });

  it("renders the root layout with children", () => {
    render(
      <Layout>
        <p>child content</p>
      </Layout>,
    );
    expect(screen.getByText("child content")).toBeDefined();
  });
});
