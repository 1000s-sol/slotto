"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { VersionedTransaction } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { BuybackTokenRow } from "@/lib/lottery/buyback-data";
import { BUYBACK_PERCENT } from "@/lib/lottery/buyback-rate";
import { solscanTxUrl } from "@/lib/lottery/config";
import { confirmSignatureViaApi } from "@/lib/lottery/confirm-signature-client";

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
  onComplete,
}: {
  row: BuybackTokenRow;
  currency: "SOL" | "USDC";
  onComplete?: () => void;
}) {
  const { publicKey, connected, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();
  const [percent, setPercent] = useState(100);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [vaultReady, setVaultReady] = useState<boolean | null>(null);
  const [vaultHint, setVaultHint] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/buyback/status", { cache: "no-store" });
        const json = (await res.json()) as {
          vaultSignerConfigured?: boolean;
          reason?: string;
          expectedVault?: string;
          loadedPubkey?: string;
        };
        if (cancelled) return;
        setVaultReady(!!json.vaultSignerConfigured);
        if (json.vaultSignerConfigured) {
          setVaultHint(null);
        } else if (json.reason === "pubkey_mismatch") {
          setVaultHint(
            `Vault key pubkey mismatch (got ${json.loadedPubkey ?? "?"}, need ${json.expectedVault ?? "team vault"})`,
          );
        } else if (json.reason === "parse_failed") {
          setVaultHint(
            "LOTTERY_TEAM_VAULT_SECRET_KEY is set but could not be parsed (use JSON byte array or base58)",
          );
        } else if (json.reason === "missing") {
          setVaultHint("LOTTERY_TEAM_VAULT_SECRET_KEY is not set on this deploy");
        } else {
          setVaultHint(null);
        }
      } catch {
        if (!cancelled) {
          setVaultReady(false);
          setVaultHint(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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

  const canBuy =
    row.tokensHeld > 0 &&
    row.buybackSol != null &&
    row.buybackSol > 0 &&
    vaultReady === true;

  const onConfirm = useCallback(async () => {
    setError(null);
    setSignature(null);

    if (!connected || !publicKey) {
      setVisible(true);
      return;
    }
    if (!signTransaction) {
      setError("This wallet cannot sign transactions here.");
      return;
    }
    if (!canBuy) {
      setError(
        vaultReady === false
          ? "Buyback vault signer is not configured yet"
          : "Nothing available to buy back",
      );
      return;
    }

    setBusy(true);
    try {
      const quoteRes = await fetch("/api/buyback/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mint: row.mint,
          buyer: publicKey.toBase58(),
          percent,
        }),
      });
      const quoted = (await quoteRes.json()) as {
        ok?: boolean;
        error?: string;
        quoteToken?: string;
        quote?: { buybackSol?: number; percent?: number };
      };
      if (!quoteRes.ok || !quoted.quoteToken) {
        throw new Error(quoted.error ?? "Could not lock buyback quote");
      }

      const buildRes = await fetch("/api/buyback/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quoteToken: quoted.quoteToken }),
      });
      const built = (await buildRes.json()) as {
        ok?: boolean;
        error?: string;
        transaction?: string;
      };
      if (!buildRes.ok || !built.transaction) {
        throw new Error(built.error ?? "Could not build buyback transaction");
      }

      const tx = VersionedTransaction.deserialize(
        Buffer.from(built.transaction, "base64"),
      );
      const signed = await signTransaction(tx);
      const sendRes = await fetch("/api/buyback/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transaction: Buffer.from(signed.serialize()).toString("base64"),
        }),
      });
      const sent = (await sendRes.json()) as {
        ok?: boolean;
        signature?: string;
        error?: string;
      };
      if (!sendRes.ok || !sent.signature) {
        throw new Error(sent.error ?? "Broadcast failed");
      }
      setSignature(sent.signature);
      const conf = await confirmSignatureViaApi(sent.signature);
      if (!conf.confirmed) {
        throw new Error(conf.error ?? "Confirmation timed out — check Solscan");
      }
      onComplete?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Buyback failed");
    } finally {
      setBusy(false);
    }
  }, [
    canBuy,
    connected,
    onComplete,
    percent,
    publicKey,
    row.mint,
    setVisible,
    signTransaction,
    vaultReady,
  ]);

  const buttonLabel = !connected
    ? "Connect wallet to buy back"
    : busy
      ? "Confirming…"
      : vaultReady === false
        ? "Vault signer not configured"
        : vaultReady === null
          ? "Checking vault…"
          : !canBuy
            ? "Nothing available to buy back"
            : `Confirm ${percent}% buyback`;

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-accent-cyan/30 bg-accent-cyan/5 p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-cyan">
            Founder buyback
          </p>
          <p className="mt-1 text-sm text-foreground">
            Buy back {row.symbol} at {BUYBACK_PERCENT}% of market value
          </p>
        </div>
        <p className="shrink-0 text-xs text-muted">
          Vault: {formatTokens(row.tokensHeld)} {row.symbol}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={busy}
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
          disabled={busy}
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

      {vaultHint && !error ? (
        <p className="mt-3 break-words text-xs text-amber-200">{vaultHint}</p>
      ) : null}
      {error ? (
        <p className="mt-3 break-words text-xs text-red-300">{error}</p>
      ) : null}
      {signature ? (
        <p className="mt-3 text-xs text-accent-cyan">
          Buyback submitted.{" "}
          <a
            href={solscanTxUrl(signature)}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            View on Solscan
          </a>
        </p>
      ) : null}

      <button
        type="button"
        disabled={busy || (connected && !canBuy)}
        onClick={() => void onConfirm()}
        className="mt-4 w-full rounded-xl border border-accent-cyan/40 bg-accent-cyan/15 px-4 py-3 text-sm font-semibold text-accent-cyan transition hover:bg-accent-cyan/25 disabled:cursor-not-allowed disabled:border-border disabled:bg-bg-elevated/80 disabled:text-muted"
      >
        {buttonLabel}
      </button>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        Quote locks for two minutes at current buyback pricing. SOL pays from
        your connected wallet; tokens return to the same wallet.
      </p>
    </div>
  );
}
