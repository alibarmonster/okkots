// Dot-screen footer pointer gating: the dot field reacts to the pointer only on a
// fine hover pointer with motion allowed, and the canvas backing store is capped
// at a 1.5 pixel ratio so a retina screen cannot make it crawl.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DotScreenFooter } from "../components/ui/dot-screen-footer/dot-screen-footer";

/** Queries the footer (and its loop) ask for, with per-test results. */
const media: Record<string, boolean> = {
  "(prefers-reduced-motion: reduce)": false,
  "(hover: hover) and (pointer: fine)": true,
};

/** rAF callbacks captured here; flushed manually so wakes are observable. */
const frames: FrameRequestCallback[] = [];

/** Every ResizeObserver the components create, so a resize can be replayed. */
const resizers: Array<(entries: unknown[]) => void> = [];

beforeEach(() => {
  media["(prefers-reduced-motion: reduce)"] = false;
  media["(hover: hover) and (pointer: fine)"] = true;
  frames.length = 0;
  resizers.length = 0;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: media[query] ?? false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  });
  vi.stubGlobal("devicePixelRatio", 5);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: (entries: unknown[]) => void) {
        resizers.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // The loop must consider the footer on screen for wakes to matter.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly cb: IntersectionObserverCallback) {}
      observe(target: Element) {
        const entry = { isIntersecting: true, target } as unknown as IntersectionObserverEntry;
        this.cb([entry], this as unknown as IntersectionObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom cannot draw; a recording fake is enough for layout and wakes.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
    const ctx = {
      canvas: document.createElement("canvas"),
      fillStyle: "",
      globalAlpha: 1,
      font: "",
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      setTransform: () => {},
      clearRect: () => {},
      fillRect: () => {},
      drawImage: () => {},
      fillText: () => {},
      translate: () => {},
      rotate: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      closePath: () => {},
      arc: () => {},
      fill: () => {},
      putImageData: () => {},
      createImageData: (size: number) => ({ data: new Uint8ClampedArray(size * size * 4) }),
      getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]), width: 1, height: 1 }),
      measureText: () => ({
        width: 100,
        actualBoundingBoxLeft: 10,
        actualBoundingBoxRight: 90,
        actualBoundingBoxAscent: 70,
      }),
    };
    return ctx as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Runs queued frames with an advancing clock until the loop goes back to sleep. */
function settle() {
  let now = 0;
  while (frames.length) {
    now += 16;
    frames.shift()!(now);
  }
}

function renderFooter() {
  const { container } = render(
    <DotScreenFooter
      wordmark="OKKOTS"
      gap={8}
      radius={56}
      plates={2}
      angle={15}
      crop={0.18}
      grain={0}
      backToTop={false}
    />,
  );
  const canvas = container.querySelector("canvas");
  expect(canvas).not.toBeNull();
  return { host: canvas!.parentElement as HTMLElement, canvas: canvas! };
}

/** A pointer event with coordinates, as the footer's own listeners read it. */
const move = (target: Element) =>
  target.dispatchEvent(new MouseEvent("pointermove", { clientX: 40, clientY: 30, bubbles: true }));

describe("dot-screen-footer pointer gating", () => {
  it("wakes the dot loop for a pointer move on a fine hover pointer", () => {
    const { host } = renderFooter();
    settle();
    frames.length = 0;
    move(host);
    expect(frames.length).toBeGreaterThan(0);
  });

  it("stays a still print on a touch pointer", () => {
    media["(hover: hover) and (pointer: fine)"] = false;
    const { host } = renderFooter();
    settle();
    frames.length = 0;
    move(host);
    expect(frames.length).toBe(0);
  });

  it("stays a still print under reduced motion", () => {
    media["(prefers-reduced-motion: reduce)"] = true;
    const { host } = renderFooter();
    settle();
    frames.length = 0;
    move(host);
    expect(frames.length).toBe(0);
  });

  it("caps the canvas backing store at a 1.5 pixel ratio", () => {
    const { host, canvas } = renderFooter();
    // jsdom reports no layout; give the host a size and replay the resize.
    Object.defineProperty(host, "clientWidth", { configurable: true, get: () => 100 });
    Object.defineProperty(host, "clientHeight", { configurable: true, get: () => 50 });
    expect(resizers.length).toBeGreaterThan(0);
    for (const resize of resizers) resize([]);
    // devicePixelRatio 5: a 2x cap would write 200; the 1.5 cap writes 150.
    expect(canvas.width).toBe(150);
  });
});
