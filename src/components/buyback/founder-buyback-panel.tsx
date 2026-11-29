"use client";

import { useMemo, useState } from "react";

import type { BuybackTokenRow } from "@/lib/lottery/buyback-data";
import { BUYBACK_PERCENT } from "@/lib/lottery/buyback-rate";

const PRESETS = [10, 25, 50, 75, 100] as const;

function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "0";
  if (n >= 1_000_000) {
    return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  if (n >= 1) {
    return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  return n.toLocaleString(undefined, { maximumSignificantDigits: 6 });
}

function formatSol(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })} SOL`;
}

export function FounderBuybackPanel({
  row,
  currency,
}: {
  row: BuybackTokenRow;
  currency: "SOL" | "USDC";
}) {
  const [percent, setPercent] = useState(100);

  const tokensOut = useMemo(
    () => (row.tokensHeld * percent) / 100,
    [row.tokensHeld, percent],
  );
  const paySol = useMemo(() => {
    if (row.buybackSol == null) return null;
    return (row.buybackSol * percent) / 100;
  }, [row.buybackSol, percent]);
  const payUsd = useMemo(() => {
    if (row.buybackUsd == null) return null;
    return (row.buybackUsd * percent) / 100;
  }, [row.buybackUsd, percent]);
  const saveSol = useMemo(() => {
    if (row.savingSol == null) return null;
    return (row.savingSol * percent) / 100;
  }, [row.savingSol, percent]);
  const saveUsd = useMemo(() => {
    if (row.savingUsd == null) return null;
    return (row.savingUsd * percent) / 100;
  }, [row.savingUsd, percent]);

  const payLabel =
    currency === "SOL"
      ? formatSol(paySol)
      : payUsd == null
        ? "—"
        : `$${payUsd.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
  const saveLabel =
    currency === "SOL"
      ? formatSol(saveSol)
      : saveUsd == null
        ? "—"
        : `$${saveUsd.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;

  return (
    <div className="rounded-xl border border-accent-cyan/30 bg-accent-cyan/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-cyan">
            Founder buyback
          </p>
          <p className="mt-1 text-sm text-foreground">
            Buy back {row.symbol} at {BUYBACK_PERCENT}% of market value
          </p>
        </div>
        <p className="text-xs text-muted">
          Vault: {formatTokens(row.tokensHeld)} {row.symbol}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPercent(p)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              percent === p
                ? "bg-accent-cyan/25 text-accent-cyan"
                : "border border-border text-muted hover:text-foreground"
            }`}
          >
            {p}%
          </button>
        ))}
      </div>

      <label className="mt-4 block">
        <span className="sr-only">Buyback percent</span>
        <input
          type="range"
          min={1}
          max={100}
          step={1}
          value={percent}
          onChange={(e) => setPercent(Number(e.target.value))}
          className="w-full accent-cyan-400"
        />
        <div className="mt-1 flex justify-between text-[11px] text-muted">
          <span>1%</span>
          <span className="font-semibold text-foreground">{percent}%</span>
          <span>100%</span>
        </div>
      </label>

      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-lg border border-border/60 bg-bg-deep/40 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wide text-muted">
            You receive
          </dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
            {formatTokens(tokensOut)} {row.symbol}
          </dd>
        </div>
        <div className="rounded-lg border border-border/60 bg-bg-deep/40 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wide text-muted">
            You pay ({BUYBACK_PERCENT}%)
          </dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-accent-cyan">
            {payLabel}
          </dd>
        </div>
        <div className="rounded-lg border border-border/60 bg-bg-deep/40 px-3 py-2">
          <dt className="text-[11px] uppercase tracking-wide text-muted">
            You save
          </dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-accent-gold">
            {saveLabel}
          </dd>
        </div>
      </dl>

      <button
        type="button"
        disabled
        title="On-chain buyback opens once the team vault signer is configured"
        className="mt-4 w-full rounded-xl border border-border bg-bg-elevated/80 px-4 py-3 text-sm font-semibold text-muted disabled:cursor-not-allowed"
      >
        Confirm buyback — opening soon
      </button>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        Quote locked at current buyback pricing. SOL pays from your connected
        wallet; tokens return to the same wallet. Execution turns on after the
        vault signer is added.
      </p>
    </div>
  );
}
