"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { VersionedTransaction } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";

import { WalletConnectButton } from "@/components/solana/wallet-connect-button";
import { solscanTxUrl } from "@/lib/lottery/config";
import { confirmSignatureViaApi } from "@/lib/lottery/confirm-signature-client";
import {
  SWAP_PLATFORM_FEE_LAMPORTS,
  swapListedTokens,
  type SwapToken,
} from "@/lib/swap/config";

type QuoteJson = {
  ok?: boolean;
  error?: string;
  jupiterInAmount?: string;
  jupiterOutAmount?: string;
  userOutAmount?: string;
  royaltyAmount?: string;
  royaltySide?: "input" | "output" | null;
  royaltyMint?: string | null;
  royaltyWallet?: string | null;
  platformFeeLamports?: number;
  routeLabels?: string[];
  priceImpactPct?: string;
  inputSymbol?: string;
  outputSymbol?: string;
  inputDecimals?: number;
  outputDecimals?: number;
};

function formatUnits(amount: string | bigint, decimals: number): string {
  const raw = typeof amount === "bigint" ? amount : BigInt(amount || "0");
  const zero = BigInt(0);
  const neg = raw < zero;
  const v = neg ? -raw : raw;
  const base = BigInt(10) ** BigInt(decimals);
  const whole = v / base;
  const frac = v % base;
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  const body = fracStr ? `${whole.toString()}.${fracStr}` : whole.toString();
  return neg ? `-${body}` : body;
}

function parseUnits(input: string, decimals: number): bigint | null {
  const t = input.trim();
  if (!t || !/^\d*\.?\d*$/.test(t)) return null;
  const [w = "0", f = ""] = t.split(".");
  if (f.length > decimals) return null;
  const frac = f.padEnd(decimals, "0");
  try {
    return BigInt(w || "0") * BigInt(10) ** BigInt(decimals) + BigInt(frac || "0");
  } catch {
    return null;
  }
}

export function SwapPageClient() {
  const tokens = useMemo(() => swapListedTokens(), []);
  const projectTokens = useMemo(
    () => tokens.filter((t) => t.kind === "project"),
    [tokens],
  );
  const { publicKey, connected, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();

  const [payToken, setPayToken] = useState<SwapToken>(
    () => tokens.find((t) => t.symbol === "SOL") ?? tokens[0]!,
  );
  const [receiveToken, setReceiveToken] = useState<SwapToken>(
    () => projectTokens[0] ?? tokens[1]!,
  );
  const [amountStr, setAmountStr] = useState("1");
  const [quote, setQuote] = useState<QuoteJson | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);

  const amountBase = useMemo(
    () => parseUnits(amountStr, payToken.decimals),
    [amountStr, payToken.decimals],
  );

  const missingRoyaltyWallet = useMemo(() => {
    const involved = [payToken, receiveToken].find(
      (t) => t.kind === "project" && (t.royaltiesBps ?? 0) > 0,
    );
    if (!involved) return null;
    if (involved.royaltiesWallet?.trim()) return null;
    return involved.symbol;
  }, [payToken, receiveToken]);

  const refreshQuote = useCallback(async () => {
    setQuoteError(null);
    setSignature(null);
    if (!amountBase || amountBase <= BigInt(0)) {
      setQuote(null);
      return;
    }
    if (payToken.mint === receiveToken.mint) {
      setQuote(null);
      setQuoteError("Choose two different tokens");
      return;
    }
    setQuoting(true);
    try {
      const params = new URLSearchParams({
        inputMint: payToken.mint,
        outputMint: receiveToken.mint,
        amount: amountBase.toString(),
        slippageBps: "100",
      });
      const res = await fetch(`/api/swap/quote?${params}`, { cache: "no-store" });
      const json = (await res.json()) as QuoteJson;
      if (!res.ok || !json.ok) {
        setQuote(null);
        setQuoteError(json.error ?? "Quote failed");
        return;
      }
      setQuote(json);
    } catch (e) {
      setQuote(null);
      setQuoteError(e instanceof Error ? e.message : "Quote failed");
    } finally {
      setQuoting(false);
    }
  }, [amountBase, payToken.mint, receiveToken.mint]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void refreshQuote();
    }, 350);
    return () => window.clearTimeout(t);
  }, [refreshQuote]);

  const flip = () => {
    setPayToken(receiveToken);
    setReceiveToken(payToken);
    setAmountStr("");
    setQuote(null);
  };

  const onSwap = async () => {
    setTxError(null);
    setSignature(null);
    if (!connected || !publicKey) {
      setVisible(true);
      return;
    }
    if (!signTransaction) {
      setTxError("This wallet cannot sign transactions here.");
      return;
    }
    if (!amountBase || amountBase <= BigInt(0)) {
      setTxError("Enter an amount");
      return;
    }
    if (missingRoyaltyWallet) {
      setTxError(
        `${missingRoyaltyWallet} royalties wallet is not configured yet`,
      );
      return;
    }

    setBusy(true);
    try {
      const buildRes = await fetch("/api/swap/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: publicKey.toBase58(),
          inputMint: payToken.mint,
          outputMint: receiveToken.mint,
          amount: amountBase.toString(),
          slippageBps: 100,
        }),
      });
      const built = (await buildRes.json()) as {
        ok?: boolean;
        error?: string;
        transaction?: string;
      };
      if (!buildRes.ok || !built.transaction) {
        throw new Error(built.error ?? "Could not build swap");
      }

      const tx = VersionedTransaction.deserialize(
        Buffer.from(built.transaction, "base64"),
      );
      const signed = await signTransaction(tx);
      const sendRes = await fetch("/api/swap/send", {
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
      void refreshQuote();
    } catch (e) {
      setTxError(e instanceof Error ? e.message : "Swap failed");
    } finally {
      setBusy(false);
    }
  };

  const platformFeeSol = SWAP_PLATFORM_FEE_LAMPORTS / 1e9;

  return (
    <div className="page-enter mx-auto w-full max-w-lg">
      <header className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-gold">
          Slotto Swap
        </p>
        <h1 className="mt-2 text-3xl text-foreground">Swap with royalties</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          NFT trades pay project royalties. Project tokens usually do not. Slotto
          Swap routes the best DEX quote and sends creator royalties when a listed
          project token is involved — starting with EMPIRE at 3%.
        </p>
      </header>

      <div className="rounded-2xl border border-border bg-bg-elevated/80 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.35)] sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Active tokens
          </p>
          <WalletConnectButton />
        </div>
        <p className="mb-4 text-xs text-muted">
          {tokens.map((t) => t.symbol).join(" · ")}
        </p>

        <SwapLeg
          label="You pay"
          token={payToken}
          tokens={tokens.filter((t) => t.mint !== receiveToken.mint)}
          amount={amountStr}
          onToken={setPayToken}
          onAmount={setAmountStr}
        />

        <div className="my-3 flex justify-center">
          <button
            type="button"
            onClick={flip}
            className="rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-muted hover:text-foreground"
            aria-label="Switch tokens"
          >
            ↕ Switch
          </button>
        </div>

        <SwapLeg
          label="You receive"
          token={receiveToken}
          tokens={tokens.filter((t) => t.mint !== payToken.mint)}
          amount={
            quote?.userOutAmount != null && quote.outputDecimals != null
              ? formatUnits(quote.userOutAmount, quote.outputDecimals)
              : quoting
                ? "…"
                : ""
          }
          onToken={setReceiveToken}
          readOnlyAmount
        />

        <div className="mt-4 space-y-1.5 rounded-xl border border-border/70 bg-surface/40 px-3 py-3 text-xs text-muted">
          <Row
            label="Platform fee"
            value={`${platformFeeSol.toFixed(4)} SOL (same as ticket sales)`}
          />
          {quote?.royaltyAmount &&
          quote.royaltyAmount !== "0" &&
          quote.royaltySide ? (
            <Row
              label={`${receiveToken.kind === "project" || payToken.kind === "project" ? (payToken.kind === "project" ? payToken.symbol : receiveToken.symbol) : "Project"} royalty (3%)`}
              value={`${formatUnits(
                quote.royaltyAmount,
                (quote.royaltySide === "input"
                  ? payToken.decimals
                  : receiveToken.decimals) ?? 0,
              )} ${quote.royaltySide === "input" ? payToken.symbol : receiveToken.symbol}`}
            />
          ) : (
            <Row label="Project royalty" value="None on this pair" />
          )}
          <Row
            label="Route"
            value={
              quoting
                ? "Finding best DEX…"
                : quote?.routeLabels?.length
                  ? quote.routeLabels.join(" → ")
                  : "—"
            }
          />
          <Row
            label="Price impact"
            value={
              quote?.priceImpactPct != null
                ? `${Number(quote.priceImpactPct).toFixed(3)}%`
                : "—"
            }
          />
        </div>

        {missingRoyaltyWallet ? (
          <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
            {missingRoyaltyWallet} royalties wallet is not set yet. Add{" "}
            <code className="text-[11px]">NEXT_PUBLIC_SWAP_EMPIRE_ROYALTIES_WALLET</code>{" "}
            to enable EMPIRE swaps.
          </p>
        ) : null}
        {quoteError ? (
          <p className="mt-3 text-xs text-red-300">{quoteError}</p>
        ) : null}
        {txError ? <p className="mt-3 text-xs text-red-300">{txError}</p> : null}
        {signature ? (
          <p className="mt-3 text-xs text-accent-cyan">
            Swapped.{" "}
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
          disabled={
            busy ||
            quoting ||
            !amountBase ||
            !!quoteError ||
            !!missingRoyaltyWallet ||
            payToken.mint === receiveToken.mint
          }
          onClick={() => void onSwap()}
          className="mt-4 w-full rounded-xl bg-gradient-to-r from-accent-gold to-[#e8a317] px-4 py-3.5 text-sm font-semibold text-bg-deep disabled:cursor-not-allowed disabled:opacity-50"
        >
          {!connected
            ? "Connect wallet"
            : busy
              ? "Confirm in wallet…"
              : quoting
                ? "Updating quote…"
                : `Swap ${payToken.symbol} → ${receiveToken.symbol}`}
        </button>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span>{label}</span>
      <span className="max-w-[60%] text-right text-foreground/90">{value}</span>
    </div>
  );
}

function SwapLeg({
  label,
  token,
  tokens,
  amount,
  onToken,
  onAmount,
  readOnlyAmount,
}: {
  label: string;
  token: SwapToken;
  tokens: SwapToken[];
  amount: string;
  onToken: (t: SwapToken) => void;
  onAmount?: (v: string) => void;
  readOnlyAmount?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface/50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">
          {label}
        </span>
        <select
          value={token.id}
          onChange={(e) => {
            const next = tokens.find((t) => t.id === e.target.value);
            if (next) onToken(next);
          }}
          className="rounded-lg border border-border bg-bg-deep px-2 py-1 text-sm font-semibold text-foreground"
        >
          {tokens.map((t) => (
            <option key={t.id} value={t.id}>
              {t.symbol}
            </option>
          ))}
        </select>
      </div>
      {readOnlyAmount ? (
        <p className="font-mono text-2xl text-foreground">{amount || "0"}</p>
      ) : (
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => onAmount?.(e.target.value)}
          placeholder="0"
          className="w-full bg-transparent font-mono text-2xl text-foreground outline-none placeholder:text-muted/50"
        />
      )}
      <p className="mt-1 text-[11px] text-muted">{token.name}</p>
    </div>
  );
}
