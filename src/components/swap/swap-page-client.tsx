"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { WalletConnectButton } from "@/components/solana/wallet-connect-button";
import { FounderRoyaltiesPanel } from "@/components/swap/founder-royalties-panel";
import { SwapDexLogoStrip } from "@/components/swap/swap-dex-logo-strip";
import { solscanTxUrl } from "@/lib/lottery/config";
import { confirmSignatureViaApi } from "@/lib/lottery/confirm-signature-client";
import {
  SWAP_BASE_TOKENS,
  SWAP_DONATION_DEFAULT_PERCENT,
  SWAP_DONATION_PERCENTS,
  SWAP_PLATFORM_FEE_LAMPORTS,
  type SwapDonationPercent,
  type SwapToken,
} from "@/lib/swap/config";
import type { SwapMarketSnapshot } from "@/lib/swap/market";
import type { SwapTradePublic } from "@/lib/swap/trades-db";

const SWAP_RESUME_KEY = "slotto_swap_payfirst_resume";

type SwapResumeState = {
  quoteToken: string;
  payTxSignature: string;
  user: string;
  inputSymbol: string;
  outputSymbol: string;
};

type LockJson = {
  ok?: boolean;
  error?: string;
  quoteToken?: string;
  vault?: string;
  vaultAta?: string | null;
  tokenProgramId?: string | null;
  payKind?: "sol" | "spl";
  payLamports?: string;
  payTokenRaw?: string | null;
  inputMint?: string;
  outputMint?: string;
  inputSymbol?: string;
  outputSymbol?: string;
  inputDecimals?: number;
  userOutAmount?: string;
  royaltyAmount?: string;
  royaltyMint?: string | null;
  royaltyWallet?: string | null;
  platformFeeLamports?: number;
  routeLabels?: string[];
};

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

async function broadcastSignedPayTx(raw: Uint8Array): Promise<string> {
  const res = await fetch("/api/swap/send-pay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      transaction: Buffer.from(raw).toString("base64"),
    }),
  });
  const json = (await res.json()) as { signature?: string; error?: string };
  if (!res.ok || !json.signature) {
    throw new Error(json.error ?? "Could not broadcast payment");
  }
  return json.signature;
}

function loadSwapResume(user: string): SwapResumeState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SWAP_RESUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SwapResumeState;
    if (parsed.user !== user || !parsed.quoteToken || !parsed.payTxSignature) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveSwapResume(state: SwapResumeState): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(SWAP_RESUME_KEY, JSON.stringify(state));
}

function clearSwapResume(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(SWAP_RESUME_KEY);
}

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
  royaltiesBps?: number;
  donationPercent?: number;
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

function shorten(addr: string) {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

function formatUsd(n: number | null | undefined, digits = 4): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1000) {
    return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  return `$${n.toLocaleString(undefined, {
    minimumFractionDigits: Math.min(2, digits),
    maximumFractionDigits: digits,
  })}`;
}

function formatPct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}

function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function SwapPageClient() {
  // Public list starts with base legs only; project tokens load from
  // /api/swap/tokens once a royalties wallet is configured.
  const [tokens, setTokens] = useState<SwapToken[]>(() => [...SWAP_BASE_TOKENS]);
  const projectTokens = useMemo(
    () => tokens.filter((t) => t.kind === "project"),
    [tokens],
  );
  const { publicKey, connected, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();

  const [focusProject, setFocusProject] = useState<SwapToken | null>(null);
  const [payToken, setPayToken] = useState<SwapToken>(
    () => SWAP_BASE_TOKENS.find((t) => t.symbol === "SOL") ?? SWAP_BASE_TOKENS[0]!,
  );
  // Placeholder until /api/swap/tokens hydrates a tradable project token.
  const [receiveToken, setReceiveToken] = useState<SwapToken>(
    () => SWAP_BASE_TOKENS.find((t) => t.symbol === "USDC") ?? SWAP_BASE_TOKENS[0]!,
  );
  const hydratedProjectLeg = useRef(false);
  const [amountStr, setAmountStr] = useState("1");
  const [donationPercent, setDonationPercent] = useState<SwapDonationPercent>(
    SWAP_DONATION_DEFAULT_PERCENT,
  );
  const [quote, setQuote] = useState<QuoteJson | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [paySignature, setPaySignature] = useState<string | null>(null);
  const [lockedQuoteToken, setLockedQuoteToken] = useState<string | null>(null);
  const [resumeReady, setResumeReady] = useState(false);

  const [market, setMarket] = useState<SwapMarketSnapshot | null>(null);
  const [trades, setTrades] = useState<SwapTradePublic[]>([]);
  const [totalRoyaltyAmount, setTotalRoyaltyAmount] = useState("0");
  const [royaltyTradeCount, setRoyaltyTradeCount] = useState(0);

  const amountBase = useMemo(
    () => parseUnits(amountStr, payToken.decimals),
    [amountStr, payToken.decimals],
  );

  const activeProjectMint = useMemo(() => {
    if (payToken.kind === "project") return payToken.mint;
    if (receiveToken.kind === "project") return receiveToken.mint;
    return focusProject?.mint ?? projectTokens[0]?.mint ?? null;
  }, [payToken, receiveToken, focusProject, projectTokens]);

  const activeProject = activeProjectMint
    ? tokens.find((t) => t.mint === activeProjectMint)
    : undefined;

  const projectInTrade = payToken.kind === "project" || receiveToken.kind === "project";

  const missingRoyaltyWallet = useMemo(() => {
    const involved = [payToken, receiveToken].find((t) => t.kind === "project");
    if (!involved) return null;
    if (involved.royaltiesWallet?.trim()) return null;
    return involved.symbol;
  }, [payToken, receiveToken]);

  const refreshTokens = useCallback(async () => {
    try {
      const res = await fetch("/api/swap/tokens", { cache: "no-store" });
      const json = (await res.json()) as {
        ok?: boolean;
        tokens?: SwapToken[];
      };
      if (!res.ok || !json.tokens?.length) return;
      setTokens(json.tokens);
      const byMint = new Map(json.tokens.map((t) => [t.mint, t]));
      const projects = json.tokens.filter((t) => t.kind === "project");
      const sol =
        json.tokens.find((t) => t.symbol === "SOL") ?? json.tokens[0]!;
      const usdc = json.tokens.find((t) => t.symbol === "USDC");

      setFocusProject((prev) => {
        if (prev && byMint.has(prev.mint)) return byMint.get(prev.mint)!;
        return projects[0] ?? null;
      });

      // First hydrate: default SOL → first project so donation % is visible
      // (swaps always include a project-token donation).
      if (!hydratedProjectLeg.current && projects[0]) {
        hydratedProjectLeg.current = true;
        setPayToken(sol);
        setReceiveToken(projects[0]);
        return;
      }

      setPayToken((prev) => byMint.get(prev.mint) ?? sol);
      setReceiveToken((prev) => {
        const kept = byMint.get(prev.mint);
        if (kept) return kept;
        return projects[0] ?? usdc ?? sol;
      });
    } catch {
      /* keep static list */
    }
  }, []);

  useEffect(() => {
    void refreshTokens();
  }, [refreshTokens]);

  useEffect(() => {
    if (!publicKey) {
      setResumeReady(false);
      return;
    }
    const resume = loadSwapResume(publicKey.toBase58());
    if (!resume) {
      setResumeReady(false);
      return;
    }
    setLockedQuoteToken(resume.quoteToken);
    setPaySignature(resume.payTxSignature);
    setResumeReady(true);
  }, [publicKey]);

  const refreshMarket = useCallback(async () => {
    if (!activeProjectMint) {
      setMarket(null);
      return;
    }
    try {
      const res = await fetch(
        `/api/swap/market?mint=${encodeURIComponent(activeProjectMint)}`,
        { cache: "no-store" },
      );
      const json = (await res.json()) as {
        ok?: boolean;
        market?: SwapMarketSnapshot;
      };
      if (res.ok && json.market) setMarket(json.market);
    } catch {
      /* keep prior */
    }
  }, [activeProjectMint]);

  const refreshHistory = useCallback(async () => {
    if (!activeProjectMint) {
      setTrades([]);
      setTotalRoyaltyAmount("0");
      setRoyaltyTradeCount(0);
      return;
    }
    try {
      const res = await fetch(
        `/api/swap/history?mint=${encodeURIComponent(activeProjectMint)}&take=50`,
        { cache: "no-store" },
      );
      const json = (await res.json()) as {
        ok?: boolean;
        trades?: SwapTradePublic[];
        totalRoyaltyAmount?: string;
        royaltyTradeCount?: number;
      };
      if (!res.ok || !json.ok) return;
      setTrades(json.trades ?? []);
      setTotalRoyaltyAmount(json.totalRoyaltyAmount ?? "0");
      setRoyaltyTradeCount(json.royaltyTradeCount ?? 0);
    } catch {
      /* keep prior */
    }
  }, [activeProjectMint]);

  useEffect(() => {
    void refreshMarket();
    void refreshHistory();
    const id = window.setInterval(() => {
      void refreshMarket();
      void refreshHistory();
    }, 45_000);
    return () => window.clearInterval(id);
  }, [refreshMarket, refreshHistory]);

  const refreshQuote = useCallback(async () => {
    setQuoteError(null);
    if (!amountBase || amountBase <= BigInt(0)) {
      setQuote(null);
      return;
    }
    if (payToken.mint === receiveToken.mint) {
      setQuote(null);
      setQuoteError("Choose two different tokens");
      return;
    }
    if (payToken.kind !== "project" && receiveToken.kind !== "project") {
      setQuote(null);
      setQuoteError("Select a project token — donation is required on every swap");
      return;
    }
    setQuoting(true);
    try {
      const params = new URLSearchParams({
        inputMint: payToken.mint,
        outputMint: receiveToken.mint,
        amount: amountBase.toString(),
        slippageBps: "100",
        donationPercent: String(donationPercent),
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
  }, [amountBase, payToken.mint, receiveToken.mint, donationPercent]);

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

  const settleSwap = useCallback(
    async (opts: { quoteToken: string; payTxSignature: string }) => {
      setBusyLabel("Settling swap…");
      const confirmRes = await fetch("/api/swap/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quoteToken: opts.quoteToken,
          payTxSignature: opts.payTxSignature,
        }),
      });
      const confirmed = (await confirmRes.json()) as {
        ok?: boolean;
        error?: string;
        settleTxSignature?: string;
        payTxSignature?: string;
        userOutAmount?: string;
      };
      if (!confirmRes.ok || !confirmed.settleTxSignature) {
        throw new Error(confirmed.error ?? "Settle failed");
      }
      clearSwapResume();
      setResumeReady(false);
      setLockedQuoteToken(null);
      setPaySignature(opts.payTxSignature);
      setSignature(confirmed.settleTxSignature);
      void refreshHistory();
      void refreshQuote();
      return confirmed;
    },
    [refreshHistory, refreshQuote],
  );

  const onRetrySettle = useCallback(async () => {
    if (!lockedQuoteToken || !paySignature) return;
    setBusy(true);
    setTxError(null);
    try {
      await settleSwap({
        quoteToken: lockedQuoteToken,
        payTxSignature: paySignature,
      });
    } catch (e) {
      setTxError(e instanceof Error ? e.message : "Settle failed");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  }, [lockedQuoteToken, paySignature, settleSwap]);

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
        `${missingRoyaltyWallet} project wallet is not configured yet`,
      );
      return;
    }
    if (!projectInTrade) {
      setTxError("Select a project token — donation is required on every swap");
      return;
    }

    setBusy(true);
    setBusyLabel("Locking quote…");
    let sentPay: string | null = null;
    let lockedToken: string | null = null;

    try {
      const lockRes = await fetch("/api/swap/lock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userPublicKey: publicKey.toBase58(),
          inputMint: payToken.mint,
          outputMint: receiveToken.mint,
          amount: amountBase.toString(),
          donationPercent,
          slippageBps: 100,
        }),
      });
      const locked = (await lockRes.json()) as LockJson;
      if (!lockRes.ok || !locked.quoteToken || !locked.vault || !locked.payKind) {
        throw new Error(locked.error ?? "Could not lock swap quote");
      }
      lockedToken = locked.quoteToken;
      setLockedQuoteToken(locked.quoteToken);

      const buyer = publicKey;
      const vault = new PublicKey(locked.vault);
      const tx = new Transaction();

      if (locked.payKind === "sol") {
        const lamports = BigInt(locked.payLamports ?? "0");
        if (lamports <= BigInt(0)) {
          throw new Error("Invalid SOL payment amount");
        }
        tx.add(
          SystemProgram.transfer({
            fromPubkey: buyer,
            toPubkey: vault,
            lamports,
          }),
        );
      } else {
        const payTokenRaw = BigInt(locked.payTokenRaw ?? "0");
        const feeLamports = BigInt(locked.payLamports ?? "0");
        if (payTokenRaw <= BigInt(0)) {
          throw new Error("Invalid token payment amount");
        }
        if (!locked.vaultAta || !locked.tokenProgramId) {
          throw new Error("Vault token account unavailable — try again");
        }
        const mint = new PublicKey(locked.inputMint ?? payToken.mint);
        const tokenProgram = new PublicKey(locked.tokenProgramId);
        const vaultAta = new PublicKey(locked.vaultAta);
        const userAta = getAssociatedTokenAddressSync(
          mint,
          buyer,
          false,
          tokenProgram,
        );
        tx.add(
          createAssociatedTokenAccountIdempotentInstruction(
            buyer,
            vaultAta,
            vault,
            mint,
            tokenProgram,
          ),
          createTransferCheckedInstruction(
            userAta,
            mint,
            vaultAta,
            buyer,
            payTokenRaw,
            locked.inputDecimals ?? payToken.decimals,
            [],
            tokenProgram,
          ),
        );
        if (feeLamports > BigInt(0)) {
          tx.add(
            SystemProgram.transfer({
              fromPubkey: buyer,
              toPubkey: vault,
              lamports: feeLamports,
            }),
          );
        }
      }

      setBusyLabel("Confirm deposit in wallet…");
      const { blockhash } = await fetchServerBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = buyer;

      const signed = await signTransaction(tx);
      const payTxSignature = await broadcastSignedPayTx(signed.serialize());
      sentPay = payTxSignature;
      setPaySignature(payTxSignature);
      saveSwapResume({
        quoteToken: locked.quoteToken,
        payTxSignature,
        user: publicKey.toBase58(),
        inputSymbol: locked.inputSymbol ?? payToken.symbol,
        outputSymbol: locked.outputSymbol ?? receiveToken.symbol,
      });
      setResumeReady(true);

      const conf = await confirmSignatureViaApi(payTxSignature);
      if (!conf.confirmed) {
        console.warn("[swap] pay confirm soft-fail", conf.error);
      }

      await settleSwap({
        quoteToken: locked.quoteToken,
        payTxSignature,
      });
    } catch (e) {
      const resumeSig = sentPay ?? paySignature;
      const resumeQuote = lockedToken ?? lockedQuoteToken;
      if (resumeSig && resumeQuote && publicKey) {
        setPaySignature(resumeSig);
        setLockedQuoteToken(resumeQuote);
        setResumeReady(true);
        saveSwapResume({
          quoteToken: resumeQuote,
          payTxSignature: resumeSig,
          user: publicKey.toBase58(),
          inputSymbol: payToken.symbol,
          outputSymbol: receiveToken.symbol,
        });
      }
      setTxError(e instanceof Error ? e.message : "Swap failed");
    } finally {
      setBusy(false);
      setBusyLabel(null);
    }
  };

  const platformFeeSol = SWAP_PLATFORM_FEE_LAMPORTS / 1e9;
  const royaltyDecimals = activeProject?.decimals ?? 5;
  const royaltyUsd = useMemo(() => {
    if (market?.priceUsd == null || totalRoyaltyAmount === "0") return null;
    try {
      const raw = BigInt(totalRoyaltyAmount);
      const base = BigInt(10) ** BigInt(royaltyDecimals);
      const human = Number(raw) / Number(base);
      if (!Number.isFinite(human)) return null;
      return market.priceUsd * human;
    } catch {
      return null;
    }
  }, [market?.priceUsd, totalRoyaltyAmount, royaltyDecimals]);
  const changePositive = (market?.priceChange24hPct ?? 0) >= 0;

  return (
    <div className="page-enter w-full min-w-0">
      <header className="mb-6 flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-gold">
            Token swap with enforced project royalties
            <span className="ml-2 inline-flex items-center rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-bg-deep bg-accent-gold">
              Beta
            </span>
          </p>
          <h1 className="mt-2 text-3xl text-foreground sm:text-4xl">
            Swap &amp; support projects
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            When you buy an NFT, marketplaces send a royalty cut to the project.
            Token swaps usually skip that. Slotto Swap fixes it: you trade
            through the best DEX route and choose what percent of the
            project-token side to donate — 100% of that cut goes straight to the
            project wallet attached to that token.
          </p>
          <SwapDexLogoStrip />
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-3 sm:items-end">
          {projectTokens.length > 0 ? (
            <label className="flex flex-col gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Project token
              <select
                value={focusProject?.id ?? projectTokens[0]!.id}
                onChange={(e) => {
                  const next = projectTokens.find((t) => t.id === e.target.value);
                  if (!next) return;
                  setFocusProject(next);
                  // Keep the swap panel on the focused project when a project
                  // token is already selected on either leg.
                  if (receiveToken.kind === "project") setReceiveToken(next);
                  else if (payToken.kind === "project") setPayToken(next);
                }}
                className="min-w-[10rem] rounded-lg border border-border bg-bg-deep px-3 py-2 text-sm font-semibold normal-case tracking-normal text-foreground"
              >
                {projectTokens.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.symbol}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="max-w-xs text-right text-xs text-muted">
              No project tokens listed yet — founders save a donation wallet to
              go live.
            </p>
          )}
          <WalletConnectButton />
        </div>
      </header>

      <div className="mb-6">
        <FounderRoyaltiesPanel
          preferredMint={focusProject?.mint}
          onWalletSaved={() => void refreshTokens()}
        />
      </div>

      {/* Price / royalties strip */}
      <section className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={`${market?.symbol ?? activeProject?.symbol ?? "Token"} price`}
          value={formatUsd(market?.priceUsd, 6)}
          hint={market?.dexId ? `via ${market.dexId}` : "DexScreener"}
        />
        <StatCard
          label="24h change"
          value={formatPct(market?.priceChange24hPct)}
          hint={formatUsd(market?.volume24hUsd, 0) + " vol"}
          valueClass={
            changePositive ? "text-accent-green" : "text-red-300"
          }
        />
        <StatCard
          label={`${activeProject?.symbol ?? "Project"} donations earned`}
          value={`${formatUnits(totalRoyaltyAmount, royaltyDecimals)} ${activeProject?.symbol ?? ""}`}
          hint={
            royaltyUsd != null
              ? `≈ ${formatUsd(royaltyUsd, 2)} · ${royaltyTradeCount} supported swaps`
              : `${royaltyTradeCount} supported swaps`
          }
        />
        <StatCard
          label="Liquidity"
          value={formatUsd(market?.liquidityUsd, 0)}
          hint="Top DEX pool"
        />
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:grid-cols-[minmax(0,1fr)_24rem]">
        {/* Chart + tape */}
        <div className="min-w-0 space-y-6">
          <section className="overflow-hidden rounded-2xl border border-border bg-bg-elevated/70">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  {market?.symbol ?? activeProject?.symbol} chart
                </h2>
                <p className="text-xs text-muted">
                  Live DexScreener preview · best available pool
                </p>
              </div>
              {market?.dexUrl ? (
                <a
                  href={market.dexUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-accent-cyan hover:underline"
                >
                  Open DexScreener
                </a>
              ) : null}
            </div>
            <div className="relative aspect-[16/9] min-h-[280px] w-full bg-bg-deep sm:min-h-[360px]">
              {market?.chartEmbedUrl ? (
                <iframe
                  title={`${market.symbol} chart`}
                  src={market.chartEmbedUrl}
                  className="absolute inset-0 h-full w-full border-0"
                  allow="clipboard-write"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted">
                  Chart loads once DexScreener pair data is available for{" "}
                  {activeProject?.symbol ?? "this token"}.
                </div>
              )}
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-border bg-bg-elevated/70">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold text-foreground">
                Swap tape
              </h2>
              <p className="text-xs text-muted">
                Recent Slotto Swap fills involving {activeProject?.symbol},
                including how much users donated to the project wallet.
              </p>
            </div>
            <div className="max-h-[28rem] overflow-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="sticky top-0 bg-bg-elevated text-[11px] uppercase tracking-wider text-muted">
                  <tr className="border-b border-border">
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Trade</th>
                    <th className="px-4 py-2.5 font-medium">Donated</th>
                    <th className="px-4 py-2.5 font-medium">Wallet</th>
                    <th className="px-4 py-2.5 font-medium">Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-10 text-center text-sm text-muted"
                      >
                        No Slotto Swap trades recorded yet for{" "}
                        {activeProject?.symbol}.
                      </td>
                    </tr>
                  ) : (
                    trades.map((t) => {
                      const inTok = tokens.find((x) => x.mint === t.inputMint);
                      const outTok = tokens.find((x) => x.mint === t.outputMint);
                      const royTok = t.royaltyMint
                        ? tokens.find((x) => x.mint === t.royaltyMint)
                        : null;
                      return (
                        <tr
                          key={t.signature}
                          className="border-b border-border/60 hover:bg-surface/40"
                        >
                          <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted">
                            {relativeTime(t.createdAt)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-foreground">
                            {formatUnits(
                              t.inputAmount,
                              inTok?.decimals ?? 9,
                            )}{" "}
                            {t.inputSymbol}
                            <span className="text-muted"> → </span>
                            {formatUnits(
                              t.outputAmount,
                              outTok?.decimals ?? 9,
                            )}{" "}
                            {t.outputSymbol}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-accent-gold">
                            {t.royaltyAmount && t.royaltyAmount !== "0"
                              ? `${formatUnits(
                                  t.royaltyAmount,
                                  royTok?.decimals ?? royaltyDecimals,
                                )} ${royTok?.symbol ?? ""}`
                              : "—"}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-muted">
                            {shorten(t.wallet)}
                          </td>
                          <td className="px-4 py-2.5 text-xs">
                            <a
                              href={solscanTxUrl(t.signature)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-accent-cyan hover:underline"
                            >
                              {shorten(t.signature)}
                            </a>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Swap panel */}
        <aside className="min-w-0 xl:sticky xl:top-24 xl:self-start">
          <div className="rounded-2xl border border-border bg-bg-elevated/90 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.35)] sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                Swap
              </p>
              <p className="text-[11px] text-muted">
                {tokens.map((t) => t.symbol).join(" · ")}
              </p>
            </div>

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

            <div className="mt-4 rounded-xl border border-accent-gold/30 bg-accent-gold/5 px-3 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-accent-gold">
                Project donation
              </p>
              {projectInTrade ? (
                <>
                  <p className="mt-1 text-xs leading-snug text-muted">
                    Required — pick a percent of the{" "}
                    {activeProject?.symbol ?? "project token"} side. 100% of
                    that donation goes to the project wallet attached to this
                    token.
                  </p>
                  <div className="mt-3 grid grid-cols-4 gap-1.5">
                    {SWAP_DONATION_PERCENTS.map((pct) => {
                      const active = donationPercent === pct;
                      return (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => setDonationPercent(pct)}
                          className={
                            active
                              ? "rounded-lg bg-accent-gold px-2 py-2 text-sm font-semibold text-bg-deep"
                              : "rounded-lg border border-border bg-surface/60 px-2 py-2 text-sm font-semibold text-muted hover:text-foreground"
                          }
                        >
                          {pct}%
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="mt-1 text-xs leading-snug text-amber-100/90">
                  {projectTokens.length > 0
                    ? `Select a project token (e.g. ${projectTokens[0]!.symbol}) on one side — every Slotto Swap includes a project donation.`
                    : "No project tokens are live yet. Founders must save a donation wallet before swaps unlock."}
                </p>
              )}
            </div>

            <div className="mt-4 space-y-1.5 rounded-xl border border-border/70 bg-surface/40 px-3 py-3 text-xs text-muted">
              <Row
                label="Platform fee"
                value={`${platformFeeSol.toFixed(4)} SOL`}
              />
              {quote?.royaltyAmount &&
              quote.royaltyAmount !== "0" &&
              quote.royaltySide ? (
                <Row
                  label={`You donate (${donationPercent}%)`}
                  value={`${formatUnits(
                    quote.royaltyAmount,
                    quote.royaltySide === "input"
                      ? payToken.decimals
                      : receiveToken.decimals,
                  )} ${
                    quote.royaltySide === "input"
                      ? payToken.symbol
                      : receiveToken.symbol
                  }`}
                />
              ) : (
                <Row label="Project donation" value="None on this pair" />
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
                <span className="mr-1 font-bold">!</span>
                {missingRoyaltyWallet} project donation wallet is not set yet.
                Swaps for this token stay off until the founder saves a wallet
                above.
              </p>
            ) : null}
            {quoteError ? (
              <p className="mt-3 text-xs text-red-300">{quoteError}</p>
            ) : null}
            {txError ? (
              <p className="mt-3 text-xs text-red-300">{txError}</p>
            ) : null}
            {paySignature && !signature ? (
              <p className="mt-3 text-xs text-muted">
                Deposit sent.{" "}
                <a
                  href={solscanTxUrl(paySignature)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent-cyan underline"
                >
                  View payment
                </a>
                {resumeReady
                  ? " — if settle stalled, retry below."
                  : null}
              </p>
            ) : null}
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

            {resumeReady && paySignature && lockedQuoteToken && !signature ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onRetrySettle()}
                className="mt-4 w-full rounded-xl border border-accent-cyan/50 bg-bg-deep px-4 py-3 text-sm font-semibold text-accent-cyan disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? busyLabel ?? "Retrying settle…" : "Retry settle payout"}
              </button>
            ) : null}

            <button
              type="button"
              disabled={
                busy ||
                quoting ||
                !amountBase ||
                !!quoteError ||
                !!missingRoyaltyWallet ||
                !projectInTrade ||
                projectTokens.length === 0 ||
                payToken.mint === receiveToken.mint
              }
              onClick={() => void onSwap()}
              className="mt-4 w-full rounded-xl bg-gradient-to-r from-accent-gold to-[#e8a317] px-4 py-3.5 text-sm font-semibold text-bg-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!connected
                ? "Connect wallet"
                : !projectInTrade
                  ? "Select a project token to swap"
                  : busy
                    ? busyLabel ?? "Working…"
                    : quoting
                      ? "Updating quote…"
                      : `Swap ${payToken.symbol} → ${receiveToken.symbol}`}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  valueClass,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-bg-elevated/70 px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
        {label}
      </p>
      <p
        className={`mt-1 truncate font-mono text-lg text-foreground ${valueClass ?? ""}`}
      >
        {value}
      </p>
      {hint ? <p className="mt-1 text-[11px] text-muted">{hint}</p> : null}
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
