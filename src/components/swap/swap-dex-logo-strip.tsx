"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { SWAP_DEX_LOGOS, type SwapDexLogo } from "@/lib/swap/dex-logos";

const HIGHLIGHT_MS = 1600;
/** Seconds for one full set to scroll past on mobile. */
const MOBILE_TICKER_SEC = Math.max(18, SWAP_DEX_LOGOS.length * 2.4);

function DexIcon({
  dex,
  on,
  size,
}: {
  dex: SwapDexLogo;
  on: boolean;
  size: "desktop" | "mobile";
}) {
  const shell =
    size === "desktop"
      ? "flex aspect-square w-full max-w-[4.5rem] items-center justify-center bg-transparent"
      : "flex h-12 w-12 items-center justify-center bg-transparent";

  const img =
    size === "desktop"
      ? on
        ? "h-[85%] w-[85%] object-contain brightness-110 contrast-105 transition-all duration-500 scale-110"
        : "h-[75%] w-[75%] object-contain opacity-55 transition-all duration-500 scale-95"
      : on
        ? "h-10 w-10 object-contain brightness-110 contrast-105 transition-all duration-300 scale-110"
        : "h-9 w-9 object-contain opacity-55 transition-all duration-300 scale-90";

  return (
    <div className={shell}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={dex.src}
        alt=""
        width={48}
        height={48}
        className={img}
        decoding="async"
      />
    </div>
  );
}

/** Desktop: large icons fill the row. Mobile: 1-row ticker, center logo always lit. */
export function SwapDexLogoStrip() {
  const [active, setActive] = useState(0);
  const [centerIdx, setCenterIdx] = useState(0);
  const mobileViewportRef = useRef<HTMLDivElement>(null);
  const mobileTrackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (SWAP_DEX_LOGOS.length < 2) return;
    const id = window.setInterval(() => {
      setActive((i) => (i + 1) % SWAP_DEX_LOGOS.length);
    }, HIGHLIGHT_MS);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let raf = 0;
    const measure = () => {
      const viewport = mobileViewportRef.current;
      const track = mobileTrackRef.current;
      if (viewport && track) {
        const centerX =
          viewport.getBoundingClientRect().left + viewport.clientWidth / 2;
        let bestLogical = 0;
        let bestDist = Number.POSITIVE_INFINITY;
        const slots = track.querySelectorAll<HTMLElement>("[data-dex-i]");
        for (const el of slots) {
          const r = el.getBoundingClientRect();
          const mid = r.left + r.width / 2;
          const d = Math.abs(mid - centerX);
          if (d < bestDist) {
            bestDist = d;
            bestLogical = Number(el.dataset.dexI) || 0;
          }
        }
        setCenterIdx((prev) => (prev === bestLogical ? prev : bestLogical));
      }
      raf = window.requestAnimationFrame(measure);
    };
    raf = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const activeName =
    SWAP_DEX_LOGOS[active]?.name ?? SWAP_DEX_LOGOS[centerIdx]?.name ?? "";
  const loop = [...SWAP_DEX_LOGOS, ...SWAP_DEX_LOGOS];

  return (
    <div className="mt-4 w-full min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
        Routes across
      </p>

      {/* Tablet / desktop: fill available width, sequential highlight */}
      <div
        className="mt-3 hidden h-[5.25rem] items-start justify-between gap-2 sm:flex lg:h-[5.75rem]"
        aria-live="polite"
        aria-atomic="true"
      >
        {SWAP_DEX_LOGOS.map((dex, i) => {
          const on = i === active;
          return (
            <div
              key={dex.id}
              className="relative flex h-full min-w-0 flex-1 flex-col items-center"
            >
              <DexIcon dex={dex} on={on} size="desktop" />
              <span
                className={
                  on
                    ? "pointer-events-none mt-1.5 max-w-full truncate text-center text-[11px] font-semibold text-accent-gold opacity-100 transition-opacity duration-300"
                    : "pointer-events-none mt-1.5 max-w-full truncate text-center text-[11px] font-semibold text-accent-gold opacity-0 transition-opacity duration-300"
                }
              >
                {dex.name}
              </span>
            </div>
          );
        })}
      </div>

      {/* Phone: single-row scrolling ticker; middle logo always highlighted */}
      <div
        ref={mobileViewportRef}
        className="relative mt-3 h-[4.25rem] overflow-hidden sm:hidden"
        aria-live="polite"
        aria-atomic="true"
      >
        <div
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-bg-deep to-transparent"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-bg-deep to-transparent"
          aria-hidden
        />
        <div
          ref={mobileTrackRef}
          className="swap-dex-ticker-track gap-3 px-2"
          style={
            {
              "--swap-dex-ticker-duration": `${MOBILE_TICKER_SEC}s`,
            } as CSSProperties
          }
        >
          {loop.map((dex, i) => {
            const logical = i % SWAP_DEX_LOGOS.length;
            const on = logical === centerIdx;
            return (
              <div
                key={`${dex.id}-${i}`}
                data-dex-i={logical}
                className="relative flex h-[4.25rem] w-14 shrink-0 flex-col items-center"
              >
                <DexIcon dex={dex} on={on} size="mobile" />
                <span
                  className={
                    on
                      ? "pointer-events-none absolute bottom-0 left-1/2 max-w-[3.5rem] -translate-x-1/2 truncate text-center text-[10px] font-semibold text-accent-gold opacity-100 transition-opacity duration-200"
                      : "pointer-events-none absolute bottom-0 left-1/2 max-w-[3.5rem] -translate-x-1/2 truncate text-center text-[10px] font-semibold text-accent-gold opacity-0 transition-opacity duration-200"
                  }
                >
                  {dex.name}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <span className="sr-only">Highlighting {activeName}</span>
    </div>
  );
}
