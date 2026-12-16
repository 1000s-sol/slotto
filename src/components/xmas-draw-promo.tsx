"use client";

import { useEffect, useId, useState } from "react";

const SUBDRAW_TOKENS = [
  "EMPIRE",
  "BLUNANA",
  "RYC",
  "SERUMX",
  "LDZ",
  "CJT",
  "DEADS",
] as const;

export function XmasDrawPromo() {
  const [open, setOpen] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group relative w-full overflow-hidden rounded-2xl border border-[#f5c542]/45 bg-gradient-to-r from-[#1a3a7a]/95 via-[#1e4d2a]/80 to-[#7a1f2a]/85 px-4 py-4 text-left shadow-[0_12px_40px_rgba(0,0,0,0.35)] transition hover:border-[#f5c542]/70 sm:px-5 sm:py-5"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full bg-[#f5c542]/15 blur-2xl transition group-hover:bg-[#f5c542]/25"
        />
        <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#f5c542]">
          Christmas draw · closes Dec 23
        </p>
        <p className="mt-1.5 text-base font-semibold leading-snug text-white sm:text-lg">
          Seeded with <span className="text-[#f5c542]">6+ SOL</span> — plus
          bonus token prizes
        </p>
        <p className="mt-1 text-xs leading-relaxed text-white/75 sm:text-sm">
          Buy with EMPIRE, BLUNANA, RYC, SERUMX, LDZ, CJT, or DEADS and post to
          X for that coin&apos;s sub-draw. Tap for how to qualify.
        </p>
        <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#f5c542]">
          How the Xmas extras work
          <span aria-hidden className="transition group-hover:translate-x-0.5">
            →
          </span>
        </span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-[200] flex items-end justify-center bg-black/65 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] backdrop-blur-sm sm:items-center sm:p-4"
          role="presentation"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="max-h-[min(88dvh,720px)] w-full max-w-lg overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-[#f5c542]/35 bg-bg-elevated shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border bg-bg-elevated/95 px-5 py-4 backdrop-blur-sm">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#f5c542]">
                  Christmas special
                </p>
                <h3
                  id={titleId}
                  className="mt-1 text-lg font-semibold text-foreground"
                >
                  6+ SOL jackpot + bonus token prizes
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-border px-2.5 py-1 text-sm text-muted hover:bg-surface hover:text-foreground"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div className="space-y-5 px-5 py-5 text-sm leading-relaxed text-muted">
              <section>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Main draw
                </h4>
                <p className="mt-1.5">
                  This Christmas round is a longer{" "}
                  <span className="text-foreground">two-week draw</span> closing{" "}
                  <span className="text-foreground">23 Dec</span>, seeded with a
                  bigger starting jackpot of{" "}
                  <span className="font-semibold text-[#f5c542]">6 SOL</span>{" "}
                  (grows with ticket sales as usual).
                </p>
              </section>

              <section>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Bonus token sub-draws
                </h4>
                <p className="mt-1.5">
                  Alongside the main SOL jackpot, each of these coins has its
                  own bonus prize on draw day:{" "}
                  <span className="font-semibold text-foreground">
                    $25 of that token
                  </span>
                  <sup className="text-[#f5c542]">*</sup>.
                </p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {SUBDRAW_TOKENS.map((sym) => (
                    <li
                      key={sym}
                      className="rounded-full border border-border bg-surface/60 px-2.5 py-1 text-xs font-semibold text-foreground"
                    >
                      {sym}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] leading-snug text-muted/80">
                  <span className="text-[#f5c542]">*</span> A token prize is paid
                  only if that coin has at least 5 entrants posted to X.
                </p>
              </section>

              <section>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  How to qualify for a sub-draw
                </h4>
                <ol className="mt-2 list-decimal space-y-2 pl-4 text-muted">
                  <li>
                    <span className="text-foreground">Buy a ticket</span> paying
                    with that coin (e.g. EMPIRE ticket → EMPIRE sub-draw).
                  </li>
                  <li>
                    <span className="text-foreground">Post to X</span> about
                    that ticket / coin entry.
                  </li>
                  <li>
                    <span className="text-foreground">
                      One entry per unique user
                    </span>{" "}
                    per sub-draw — buying more tickets in the same coin
                    doesn&apos;t add extra sub-draw tickets.
                  </li>
                </ol>
                <p className="mt-3">
                  Buy with several of these coins and post to X for each, and
                  you&apos;re in each matching sub-draw{" "}
                  <span className="text-foreground">plus</span> the main SOL
                  draw.
                </p>
              </section>

              <p className="rounded-xl border border-[#f5c542]/25 bg-[#f5c542]/08 px-3 py-2.5 text-xs text-[#f5e6b8]">
                Each bonus is $25 of that token, awarded on draw day for a
                qualifying ticket buy and X post.
              </p>
            </div>

            <div className="border-t border-border px-5 py-4">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-full rounded-xl bg-gradient-to-r from-accent-gold to-[#e8a317] px-4 py-3 text-sm font-semibold text-bg-deep"
              >
                Got it — back to tickets
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
