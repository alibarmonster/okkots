// jsdom has no canvas 2D context, observers, rAF or matchMedia; the
// landing page's canvas components need all of them stubbed to render
// as their DOM shell under vitest. Shared by the scaffold and landing
// tests. Font stubs stay per-file: only the scaffold imports the
// layout, which is where next/font lives.
import { vi } from "vitest";

/** Stubs the browser APIs the landing page's effects try to use. */
export function stubLandingDom() {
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
}
