"use client";

import { useEffect, useId } from "react";

import { BUYBACK_PERCENT } from "@/lib/lottery/buyback-rate";
import { solscanTxUrl } from "@/lib/lottery/config";
import { getSiteUrl } from "@/lib/site-metadata";

export type BuybackShareDetails = {
  symbol: string;
  name: string;
  imageUrl: string | null;
  percent: number;
  tokenAmount: number;
  paySol: number;
  saveSol: number | null;
  solTxSignature: string;
  tokenTxSignature: string;
  projectXHandle?: string | null;
};

function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1) {
    return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  return n.toLocaleString(undefined, { maximumSignificantDigits: 6 });
}

function formatSol(n: number): string {
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

function buildBuybackTweetUrl(details: BuybackShareDetails): string {
  const projectBit = details.projectXHandle
    ? ` for @${details.projectXHandle}`
    : ` for ${details.name}`;
  const saveBit =
    details.saveSol != null && details.saveSol > 0
      ? `\nSaved ${formatSol(details.saveSol)} SOL vs market`
      : "";
  const text =
    `Just completed a founder buyback${projectBit} on @slottogg_ 🔄\n\n` +
    `Bought back ${formatTokens(details.tokenAmount)} $${details.symbol}\n` +
    `Paid ${formatSol(details.paySol)} SOL (${BUYBACK_PERCENT}% of market)` +
    `${saveBit}\n\n` +
    `SOL tx: ${solscanTxUrl(details.solTxSignature)}\n` +
    `Token tx: ${solscanTxUrl(details.tokenTxSignature)}\n\n` +
    `Buybacks:`;
  const params = new URLSearchParams({
    text,
    url: `${getSiteUrl().replace(/\/$/, "")}/buyback`,
  });
  return `https://twitter.com/intent/tweet?${params.toString()}`;
}

export function BuybackSuccessShare({
  open,
  onClose,
  details,
}: {
  open: boolean;
  onClose: () => void;
  details: BuybackShareDetails | null;
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open || !details) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end justify-center bg-black/60 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[min(85dvh,720px)] w-full max-w-md overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl border border-border bg-bg-elevated shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h3 id={titleId} className="text-lg font-semibold text-foreground">
              Buyback complete
            </h3>
            <p className="mt-1 text-sm text-muted">
              Share how many tokens you bought back and what you saved.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-muted hover:bg-surface hover:text-foreground"
            aria-label="Close"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              stroke="currentColor"
              strokeWidth="2"
              fill="none"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="space-y-3 px-5 py-5 text-sm">
          <div className="rounded-xl border border-border bg-surface/40 px-4 py-3">
            <p className="font-semibold text-foreground">
              {formatTokens(details.tokenAmount)} {details.symbol}
            </p>
            <p className="mt-1 text-muted">
              Paid{" "}
              <span className="font-medium text-accent-cyan">
                {formatSol(details.paySol)} SOL
              </span>
              {details.saveSol != null && details.saveSol > 0 ? (
                <>
                  {" "}
                  · saved{" "}
                  <span className="font-medium text-accent-gold">
                    {formatSol(details.saveSol)} SOL
                  </span>
                </>
              ) : null}
            </p>
            <p className="mt-1 text-xs text-muted">{details.percent}% of vault</p>
          </div>

          <div className="flex flex-col gap-2 text-xs">
            <a
              href={solscanTxUrl(details.solTxSignature)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-cyan hover:underline"
            >
              SOL payment on Solscan
            </a>
            <a
              href={solscanTxUrl(details.tokenTxSignature)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-cyan hover:underline"
            >
              Token payout on Solscan
            </a>
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-border px-5 py-4 sm:flex-row">
          <button
            type="button"
            onClick={() => {
              window.open(
                buildBuybackTweetUrl(details),
                "_blank",
                "noopener,noreferrer",
              );
            }}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-purple to-accent-blue px-4 py-2.5 text-sm font-semibold text-white"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z" />
            </svg>
            Post on X
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-muted hover:text-foreground sm:flex-1"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
