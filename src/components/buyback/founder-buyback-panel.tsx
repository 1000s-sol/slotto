"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import {
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  BuybackSuccessShare,
  type BuybackShareDetails,
} from "@/components/buyback/buyback-success-share";
import type { BuybackTokenRow } from "@/lib/lottery/buyback-data";
import { BUYBACK_PERCENT } from "@/lib/lottery/buyback-rate";
import { solscanTxUrl } from "@/lib/lottery/config";
import { confirmSignatureViaApi } from "@/lib/lottery/confirm-signature-client";

async function fetchServerBlockhash(): Promise<{
  blockhash: string;
  lastValidBlockHeight: number;
}> {
  const res = await fetch("/api/lottery/blockhash", { cache: "no-store" });
  const json = (await res.json()) as {
    blockhash?: string;
    lastValidBlockHeight?: number;
    error?: string;
  };
  if (!res.ok || !json.blockhash || json.lastValidBlockHeight == null) {
    throw new Error(json.error ?? "Could not fetch blockhash");
  }
  return {
    blockhash: json.blockhash,
    lastValidBlockHeight: json.lastValidBlockHeight,
  };
}

async function broadcastSignedSolPayment(raw: Uint8Array): Promise<string> {
  // Dedicated buyback relay — lottery send-transaction rejects System Program.
  const res = await fetch("/api/buyback/send-sol", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      transaction: Buffer.from(raw).toString("base64"),
    }),
  });
  const json = (await res.json()) as { signature?: string; error?: string };
  if (!res.ok || !json.signature) {
    throw new Error(json.error ?? "Could not broadcast SOL payment");
  }
  return json.signature;
}

const PRESETS = [10, 25, 50, 75, 100] as const;
const BUYBACK_RESUME_KEY = "slotto_founder_buyback_resume";

type BuybackResumeState = {
  mint: string;
  buyer: string;
  quoteToken: string;
  solTxSignature: string;
  percent: number;
};

type Step = "idle" | "sending_sol" | "paying_tokens" | "success";

function loadResume(mint: string, buyer: string): BuybackResumeState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(BUYBACK_RESUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BuybackResumeState;
    if (parsed.mint !== mint || parsed.buyer !== buyer) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveResume(state: BuybackResumeState): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(BUYBACK_RESUME_KEY, JSON.stringify(state));
}

function clearResume(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(BUYBACK_RESUME_KEY);
}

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
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const [solSignature, setSolSignature] = useState<string | null>(null);
  const [tokenSignature, setTokenSignature] = useState<string | null>(null);
  const [quoteToken, setQuoteToken] = useState<string | null>(null);
  const [vaultReady, setVaultReady] = useState<boolean | null>(null);
  const [vaultHint, setVaultHint] = useState<string | null>(null);
  const [shareDetails, setShareDetails] = useState<BuybackShareDetails | null>(
    null,
  );
  const [shareOpen, setShareOpen] = useState(false);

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

  useEffect(() => {
    if (!publicKey) return;
    const resume = loadResume(row.mint, publicKey.toBase58());
    if (!resume) return;
    setPercent(resume.percent);
    setQuoteToken(resume.quoteToken);
    setSolSignature(resume.solTxSignature);
    setStep("paying_tokens");
    setError(
      "Your SOL payment is on-chain. Retry token payout below if it did not finish.",
    );
  }, [publicKey, row.mint]);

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

  const confirmTokenPayout = useCallback(
    async (opts: {
      quoteToken: string;
      solTxSignature: string;
      share?: Omit<
        BuybackShareDetails,
        "solTxSignature" | "tokenTxSignature"
      >;
    }) => {
      const confirmRes = await fetch("/api/buyback/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quoteToken: opts.quoteToken,
          solTxSignature: opts.solTxSignature,
        }),
      });
      const confirmed = (await confirmRes.json()) as {
        ok?: boolean;
        error?: string;
        tokenTxSignature?: string;
        solTxSignature?: string;
        buybackSol?: number;
        percent?: number;
      };
      if (!confirmRes.ok || !confirmed.tokenTxSignature) {
        throw new Error(confirmed.error ?? "Token payout failed");
      }
      const solSig = confirmed.solTxSignature ?? opts.solTxSignature;
      setSolSignature(solSig);
      setTokenSignature(confirmed.tokenTxSignature);
      clearResume();
      setStep("success");
      if (opts.share) {
        const details: BuybackShareDetails = {
          ...opts.share,
          paySol: confirmed.buybackSol ?? opts.share.paySol,
          percent: confirmed.percent ?? opts.share.percent,
          solTxSignature: solSig,
          tokenTxSignature: confirmed.tokenTxSignature,
        };
        setShareDetails(details);
        setShareOpen(true);
      }
      onComplete?.();
    },
    [onComplete],
  );

  const onConfirm = useCallback(async () => {
    setError(null);
    setTokenSignature(null);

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
    setStep("sending_sol");
    let sentSol: string | null = null;
    let lockedQuote: string | null = null;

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
        teamVault?: string;
        quote?: {
          lamports?: string;
          tokenAmountRaw?: string;
          decimals?: number;
          buybackSol?: number;
          percent?: number;
          symbol?: string;
        };
      };
      const q = quoted.quote;
      const lamportsStr = q?.lamports;
      if (!quoteRes.ok || !quoted.quoteToken || !quoted.teamVault || !q || !lamportsStr) {
        throw new Error(quoted.error ?? "Could not lock buyback quote");
      }
      lockedQuote = quoted.quoteToken;
      setQuoteToken(quoted.quoteToken);

      const tokenRaw = BigInt(q.tokenAmountRaw ?? "0");
      const decimals = q.decimals ?? row.decimals;
      const tokenUi =
        decimals <= 0
          ? Number(tokenRaw)
          : Number(tokenRaw) / 10 ** decimals;
      const paySolLocked = q.buybackSol ?? paySol ?? 0;
      const saveSolLocked =
        saveSol != null && paySol != null && paySol > 0
          ? (saveSol * paySolLocked) / paySol
          : saveSol;

      const lamports = BigInt(lamportsStr);
      const buyer = publicKey;
      const vault = new PublicKey(quoted.teamVault);
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: buyer,
          toPubkey: vault,
          lamports,
        }),
      );
      // Browser public RPC 403s — same server blockhash/broadcast path as lottery buys.
      const { blockhash } = await fetchServerBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = buyer;

      const signed = await signTransaction(tx);
      const signature = await broadcastSignedSolPayment(signed.serialize());
      sentSol = signature;
      setSolSignature(signature);
      setStep("paying_tokens");
      saveResume({
        mint: row.mint,
        buyer: publicKey.toBase58(),
        quoteToken: quoted.quoteToken,
        solTxSignature: signature,
        percent,
      });

      const conf = await confirmSignatureViaApi(signature);
      if (!conf.confirmed) {
        console.warn("[buyback] confirm soft-fail", conf.error);
      }

      await confirmTokenPayout({
        quoteToken: quoted.quoteToken,
        solTxSignature: signature,
        share: {
          symbol: q.symbol ?? row.symbol,
          name: row.name,
          imageUrl: row.imageUrl,
          percent: q.percent ?? percent,
          tokenAmount: tokenUi,
          paySol: paySolLocked,
          saveSol: saveSolLocked,
          projectXHandle: row.projectXHandle,
        },
      });
    } catch (e) {
      const resumeSig = sentSol ?? solSignature;
      const resumeQuote = lockedQuote ?? quoteToken;
      if (resumeSig && resumeQuote && publicKey) {
        setStep("paying_tokens");
        setSolSignature(resumeSig);
        setQuoteToken(resumeQuote);
        saveResume({
          mint: row.mint,
          buyer: publicKey.toBase58(),
          quoteToken: resumeQuote,
          solTxSignature: resumeSig,
          percent,
        });
      } else {
        setStep("idle");
      }
      setError(e instanceof Error ? e.message : "Buyback failed");
    } finally {
      setBusy(false);
    }
  }, [
    canBuy,
    confirmTokenPayout,
    connected,
    paySol,
    percent,
    publicKey,
    quoteToken,
    row.decimals,
    row.imageUrl,
    row.mint,
    row.name,
    row.projectXHandle,
    row.symbol,
    saveSol,
    setVisible,
    signTransaction,
    solSignature,
    vaultReady,
  ]);

  const onRetryPayout = useCallback(async () => {
    if (!solSignature || !quoteToken) return;
    setBusy(true);
    setError(null);
    setStep("paying_tokens");
    try {
      await confirmTokenPayout({
        quoteToken,
        solTxSignature: solSignature,
        share: {
          symbol: row.symbol,
          name: row.name,
          imageUrl: row.imageUrl,
          percent,
          tokenAmount: tokensOut,
          paySol: paySol ?? 0,
          saveSol,
          projectXHandle: row.projectXHandle,
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Token payout failed");
      setStep("paying_tokens");
    } finally {
      setBusy(false);
    }
  }, [
    confirmTokenPayout,
    paySol,
    percent,
    quoteToken,
    row.imageUrl,
    row.name,
    row.projectXHandle,
    row.symbol,
    saveSol,
    solSignature,
    tokensOut,
  ]);

  const buttonLabel = !connected
    ? "Connect wallet to buy back"
    : busy && step === "sending_sol"
      ? "Sending SOL…"
      : busy && step === "paying_tokens"
        ? "Sending tokens…"
        : vaultReady === false
          ? "Vault signer not configured"
          : vaultReady === null
            ? "Checking vault…"
            : !canBuy
              ? "Nothing available to buy back"
              : `Pay ${formatSol(paySol)} · receive tokens`;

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
            disabled={busy || step === "paying_tokens" || step === "success"}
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
          disabled={busy || step === "paying_tokens" || step === "success"}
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
      {solSignature ? (
        <p className="mt-3 break-words text-xs text-muted">
          SOL payment:{" "}
          <a
            href={solscanTxUrl(solSignature)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-cyan underline"
          >
            View on Solscan
          </a>
        </p>
      ) : null}
      {tokenSignature ? (
        <p className="mt-3 break-words text-xs text-accent-cyan">
          Tokens sent.{" "}
          <a
            href={solscanTxUrl(tokenSignature)}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            View on Solscan
          </a>
        </p>
      ) : null}

      {step === "paying_tokens" && solSignature && quoteToken ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void onRetryPayout()}
          className="mt-4 w-full rounded-xl border border-accent-cyan/40 bg-accent-cyan/15 px-4 py-3 text-sm font-semibold text-accent-cyan transition hover:bg-accent-cyan/25 disabled:cursor-not-allowed disabled:border-border disabled:bg-bg-elevated/80 disabled:text-muted"
        >
          {busy ? "Sending tokens…" : "Retry token payout"}
        </button>
      ) : step === "success" ? (
        <button
          type="button"
          onClick={() => {
            if (shareDetails) setShareOpen(true);
          }}
          className="mt-4 w-full rounded-xl border border-accent-cyan/40 bg-accent-cyan/15 px-4 py-3 text-sm font-semibold text-accent-cyan transition hover:bg-accent-cyan/25"
        >
          {shareDetails ? "Share on X" : "Buyback complete"}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || (connected && !canBuy)}
          onClick={() => void onConfirm()}
          className="mt-4 w-full rounded-xl border border-accent-cyan/40 bg-accent-cyan/15 px-4 py-3 text-sm font-semibold text-accent-cyan transition hover:bg-accent-cyan/25 disabled:cursor-not-allowed disabled:border-border disabled:bg-bg-elevated/80 disabled:text-muted"
        >
          {buttonLabel}
        </button>
      )}
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        You send SOL first in a normal wallet transfer. After it confirms, Slotto
        sends {row.symbol} from the team vault to the same wallet — no co-signed
        transaction.
      </p>

      <BuybackSuccessShare
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        details={shareDetails}
      />
    </div>
  );
}
