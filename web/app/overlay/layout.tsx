// Overlay shell per Task 33: OBS loads this route as a browser source and
// composites it over the stream, so the shell forces a transparent
// document (the root layout paints the body dark for the interactive
// surfaces) and pins the 1920×1080 canvas OBS captures.
import type { ReactNode } from "react";

export default function OverlayLayout({ children }: { children: ReactNode }) {
  return (
    <div className="h-[1080px] w-[1920px]">
      <style>{`body { background: transparent !important; }`}</style>
      {children}
    </div>
  );
}
