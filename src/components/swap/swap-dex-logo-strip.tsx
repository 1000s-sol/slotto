"use client";

import { useEffect, useState } from "react";

import { SWAP_DEX_LOGOS } from "@/lib/swap/dex-logos";

const HIGHLIGHT_MS = 1600;

/** Cycles highlight across DEX logos: active one scales up, brightens, shows name. */
export function SwapDexLogoStrip() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (SWAP_DEX_LOGOS.length < 2) return;
    const id = window.setInterval(() => {
      setActive((i) => (i + 1) % SWAP_DEX_LOGOS.length);
    }, HIGHLIGHT_MS);
    return () => window.clearInterval(id);
  }, []);

  const activeName = SWAP_DEX_LOGOS[active]?.name ?? "";

  return (
    <div className="mt-4">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
        Routes across
      </p>
      {/* Fixed slot height so highlight scale never shifts content below. */}
      <div
        className="mt-2 flex h-14 flex-wrap content-start items-start gap-x-2 gap-y-0 sm:h-[3.75rem] sm:gap-x-2.5"
        aria-live="polite"
        aria-atomic="true"
      >
        {SWAP_DEX_LOGOS.map((dex, i) => {
          const on = i === active;
          return (
            <div
              key={dex.id}
              className="relative flex h-14 w-11 shrink-0 flex-col items-center sm:h-[3.75rem] sm:w-12"
            >
              <div
                className={
                  on
                    ? "flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 ring-1 ring-accent-gold/50 transition-all duration-500 sm:h-10 sm:w-10 scale-110"
                    : "flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.04] transition-all duration-500 sm:h-10 sm:w-10 scale-90"
                }
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={dex.src}
                  alt=""
                  width={36}
                  height={36}
                  className={
                    on
                      ? "h-6 w-6 rounded-md object-contain brightness-125 contrast-110 transition-all duration-500 sm:h-7 sm:w-7"
                      : "h-6 w-6 rounded-md object-contain opacity-55 brightness-75 grayscale-[35%] transition-all duration-500 sm:h-7 sm:w-7"
                  }
                />
              </div>
              <span
                className={
                  on
                    ? "pointer-events-none absolute bottom-0 left-1/2 max-w-[3.25rem] -translate-x-1/2 truncate text-center text-[10px] font-semibold text-accent-gold opacity-100 transition-opacity duration-300"
                    : "pointer-events-none absolute bottom-0 left-1/2 max-w-[3.25rem] -translate-x-1/2 truncate text-center text-[10px] font-semibold text-accent-gold opacity-0 transition-opacity duration-300"
                }
              >
                {dex.name}
              </span>
            </div>
          );
        })}
      </div>
      <span className="sr-only">Highlighting {activeName}</span>
    </div>
  );
}
