import type { CSSProperties } from "react";

/** Decorative falling snow — sits above the fixed page bg, behind all UI. */
export function Snowfall() {
  return (
    <div
      aria-hidden
      className="snowfall pointer-events-none fixed inset-0 z-[1] overflow-hidden"
    >
      {Array.from({ length: 36 }, (_, i) => (
        <span
          key={i}
          className="snowfall-flake"
          style={
            {
              ["--flake-left"]: `${(i * 17 + 7) % 100}%`,
              ["--flake-delay"]: `${-((i * 0.73) % 12)}s`,
              ["--flake-duration"]: `${10 + (i % 7) * 1.4}s`,
              ["--flake-size"]: `${3 + (i % 5)}px`,
              ["--flake-drift"]: `${((i % 5) - 2) * 28}px`,
              ["--flake-opacity"]: `${0.35 + (i % 4) * 0.12}`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
