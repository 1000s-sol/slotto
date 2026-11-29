"use client";

import { signIn } from "next-auth/react";
import { useCallback, useEffect, useId, useState } from "react";

import { FounderBuybackPanel } from "@/components/buyback/founder-buyback-panel";
import { DiscordLogo } from "@/components/discord-logo";
import type {
  BuybackSnapshot,
  BuybackTokenRow,
} from "@/lib/lottery/buyback-data";
import type { BuybackHistoryItem } from "@/lib/lottery/buyback-history";
import { BUYBACK_PERCENT } from "@/lib/lottery/buyback-rate";
import { solscanTxUrl } from "@/lib/lottery/config";
import { formatBuybackLoadError } from "@/lib/lottery/user-facing-error";

type Currency = "SOL" | "USDC";

type FounderMe = {
  loggedIn: boolean;
  hasDiscord: boolean;
  discordUsername: string | null;
  isGlobalFounder: boolean;
  managedMints: string[];
  managedSlugs: string[];
};

function formatTickets(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
}

function formatTokensHeld(n: number): string {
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

function FounderVerifiedTick({ label }: { label?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 text-accent-cyan"
      title={label ?? "Founder Discord ID on file"}
    >
      <svg
        viewBox="0 0 20 20"
        className="h-3.5 w-3.5 shrink-0"
        aria-hidden
      >
        <circle cx="10" cy="10" r="10" fill="currentColor" opacity="0.2" />
        <path
          d="M5.5 10.2 8.4 13l6-6.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="sr-only">{label ?? "Founder verified"}</span>
    </span>
  );
}

function shortenWallet(w: string): string {
  if (w.length < 10) return w;
  return `${w.slice(0, 4)}…${w.slice(-4)}`;
}

function formatHistorySol(n: number): string {
  return `${n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  })} SOL`;
}

function formatHistoryTokens(n: number, symbol: string): string {
  const amount =
    n >= 1
      ? n.toLocaleString(undefined, { maximumFractionDigits: 4 })
      : n.toLocaleString(undefined, { maximumSignificantDigits: 6 });
  return `${amount} ${symbol}`;
}

function relativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const sec = Math.round((Date.now() - t) / 1000);
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMoney(
  currency: Currency,
  sol: number | null,
  usd: number | null,
): string {
  if (currency === "SOL") {
    if (sol == null || !Number.isFinite(sol)) return "—";
    return `${sol.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })} SOL`;
  }
  if (usd == null || !Number.isFinite(usd)) return "—";
  return `$${usd.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function avatarFallbacks(url: string | null): string[] {
  if (!url) return [];
  const out: string[] = [];
  const push = (u: string) => {
    if (u && !out.includes(u)) out.push(u);
  };

  push(url);

  const cidMatch =
    url.match(/\/ipfs\/([^/?#]+)/i) ||
    (url.startsWith("ipfs://")
      ? [url, url.slice("ipfs://".length).replace(/^ipfs\//i, "")]
      : null);
  if (cidMatch?.[1]) {
    const cid = cidMatch[1];
    // Pinata first — Cloudflare / public gateways frequently 429 or hang.
    for (const gateway of [
      `https://gateway.pinata.cloud/ipfs/${cid}`,
      `https://ipfs.io/ipfs/${cid}`,
      `https://nftstorage.link/ipfs/${cid}`,
      `https://dweb.link/ipfs/${cid}`,
      `https://w3s.link/ipfs/${cid}`,
      `https://cloudflare-ipfs.com/ipfs/${cid}`,
    ]) {
      push(gateway);
    }
  }

  // Phantom’s image proxy often succeeds when origin hosts block hotlinking.
  push(
    `https://api.phantom.app/image-proxy/?image=${encodeURIComponent(out[0] ?? url)}`,
  );
  return out;
}

function TokenAvatar({
  imageUrl,
  symbol,
}: {
  imageUrl: string | null;
  symbol: string;
}) {
  const candidates = avatarFallbacks(imageUrl);
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    setIdx(0);
  }, [imageUrl]);
  const cls =
    "h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-border";
  const src = candidates[idx] ?? null;
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={src}
        alt=""
        className={cls}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          setIdx((i) => (i + 1 < candidates.length ? i + 1 : candidates.length));
        }}
      />
    );
  }
  const initial =
    (symbol || "?").replace(/[^A-Za-z0-9]/g, "").slice(0, 1).toUpperCase() ||
    "?";
  return (
    <span
      className={`${cls} inline-flex items-center justify-center bg-surface text-xs font-bold text-muted`}
      aria-hidden
    >
      {initial}
    </span>
  );
}

function DrawBreakdownModal({
  row,
  onClose,
}: {
  row: BuybackTokenRow;
  onClose: () => void;
}) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const total = row.draws.reduce((s, d) => s + d.ticketsSold, 0);

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end justify-center bg-black/70 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[min(85dvh,640px)] w-full max-w-lg overflow-x-hidden overflow-hidden rounded-2xl border border-border bg-bg-elevated shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <TokenAvatar imageUrl={row.imageUrl} symbol={row.symbol} />
            <div className="min-w-0">
              <h2
                id={titleId}
                className="truncate text-lg font-semibold text-foreground"
              >
                {row.name}
              </h2>
              <p className="text-xs text-muted">{row.symbol} ticket sales</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border px-2.5 py-1 text-sm text-muted hover:text-foreground"
          >
            Close
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-3">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3 font-medium">Draw</th>
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 text-right font-medium">Tickets</th>
              </tr>
            </thead>
            <tbody>
              {row.draws.map((d) => (
                <tr
                  key={d.onChainDrawId}
                  className="border-t border-border/60"
                >
                  <td className="py-2.5 pr-3 font-medium text-foreground">
                    {d.displayLabel}
                  </td>
                  <td className="py-2.5 pr-3 text-muted">{d.salesCloseDate}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {formatTickets(d.ticketsSold)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border">
                <td
                  colSpan={2}
                  className="py-3 pr-3 text-sm font-semibold text-foreground"
                >
                  Total
                </td>
                <td className="py-3 text-right text-sm font-semibold tabular-nums text-accent-cyan">
                  {formatTickets(total)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}

function canFounderManageRow(me: FounderMe | null, row: BuybackTokenRow): boolean {
  if (!me?.hasDiscord) return false;
  if (me.isGlobalFounder) return true;
  if (me.managedMints.includes(row.mint)) return true;
  if (row.projectSlug && me.managedSlugs.includes(row.projectSlug)) return true;
  return false;
}

export function BuybackPageClient() {
  const [currency, setCurrency] = useState<Currency>("SOL");
  const [data, setData] = useState<BuybackSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<BuybackTokenRow | null>(null);
  const [founder, setFounder] = useState<FounderMe | null>(null);
  const [expandedMint, setExpandedMint] = useState<string | null>(null);
  const [history, setHistory] = useState<BuybackHistoryItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/buyback", { cache: "no-store" });
      const json = (await res.json()) as BuybackSnapshot & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Failed to load buyback data");
      }
      setData(json);
    } catch (e) {
      setError(formatBuybackLoadError(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFounder = useCallback(async () => {
    try {
      const res = await fetch("/api/founder/me", { cache: "no-store" });
      const json = (await res.json()) as FounderMe;
      setFounder(json);
    } catch {
      setFounder(null);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/buyback/history?limit=40", {
        cache: "no-store",
      });
      const json = (await res.json()) as {
        transactions?: BuybackHistoryItem[];
      };
      if (res.ok) setHistory(json.transactions ?? []);
    } catch {
      /* keep prior history */
    }
  }, []);

  const refreshAll = useCallback(() => {
    void load();
    void loadHistory();
  }, [load, loadHistory]);

  useEffect(() => {
    void load();
    void loadFounder();
    void loadHistory();
  }, [load, loadFounder, loadHistory]);

  useEffect(() => {
    const t = window.setInterval(() => void loadHistory(), 30_000);
    return () => window.clearInterval(t);
  }, [loadHistory]);

  const founderRows =
    data?.tokens.filter((row) => canFounderManageRow(founder, row)) ?? [];

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">Buyback</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Profit from SPL token ticket sales is passed on to the associated
          projects through token buybacks. Slotto holds project tokens received
          from ticket purchases and offers founders a buyback at{" "}
          <span className="text-foreground">{BUYBACK_PERCENT}% of current market value</span>
          — a {100 - BUYBACK_PERCENT}% saving versus buying the same tokens on the open market.
        </p>
      </header>

      {!founder?.hasDiscord ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-bg-elevated/70 px-4 py-3">
          <p className="text-sm text-muted">
            Project founders: connect Discord to unlock buyback controls for
            your token.
          </p>
          <button
            type="button"
            onClick={() =>
              void signIn("discord", { callbackUrl: window.location.href })
            }
            className="inline-flex items-center gap-2 rounded-lg bg-[#5865F2] px-3 py-1.5 text-xs font-semibold text-white"
          >
            <DiscordLogo size={16} variant="white" className="shrink-0" />
            Connect Discord
          </button>
        </div>
      ) : founderRows.length > 0 ? (
        <div className="rounded-2xl border border-accent-cyan/30 bg-accent-cyan/5 px-4 py-3 text-sm text-muted">
          Signed in as{" "}
          <span className="font-semibold text-foreground">
            {founder.discordUsername ?? "founder"}
          </span>
          {founder.isGlobalFounder ? " · full founder access" : null}. Open a
          token below to set buyback amount.
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-bg-elevated/70 px-4 py-3 text-sm text-muted">
          Discord connected
          {founder.discordUsername ? ` as ${founder.discordUsername}` : ""}.
          No founder buyback is assigned to this account yet.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">
          Production draws only. Holdings in Slotto team vault.
        </p>
        <div
          className="inline-flex rounded-xl border border-border bg-bg-elevated/70 p-0.5"
          role="group"
          aria-label="Display currency"
        >
          {(["SOL", "USDC"] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCurrency(c)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                currency === c
                  ? "bg-accent-cyan/20 text-accent-cyan"
                  : "text-muted hover:text-foreground"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="rounded-2xl border border-border bg-bg-elevated/70 p-6 text-sm text-muted">
          Loading buyback data…
        </p>
      ) : null}

      {error ? (
        <div className="space-y-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-6">
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-bg-elevated"
          >
            Retry
          </button>
        </div>
      ) : null}

      {!loading && !error && data && data.tokens.length === 0 ? (
        <p className="rounded-2xl border border-border bg-bg-elevated/70 p-6 text-sm text-muted">
          No project tokens on production draws yet.
        </p>
      ) : null}

      {!loading && !error && data && data.tokens.length > 0 ? (
        <div className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-border bg-bg-elevated/70">
          <div className="overflow-x-auto">
            <div className="grid min-w-[720px] grid-cols-[minmax(12rem,1.4fr)_repeat(5,minmax(0,1fr))] border-b border-border px-4 py-3 text-xs uppercase tracking-wide text-muted">
              <div className="font-medium">Token</div>
              <div className="text-right font-medium">Total sales</div>
              <div className="text-right font-medium">Tokens held</div>
              <div className="text-right font-medium">Current value</div>
              <div className="text-right font-medium">
                Buyback ({BUYBACK_PERCENT}%)
              </div>
              <div className="text-right font-medium">Project saving</div>
            </div>
          </div>

          {data.tokens.map((row) => {
            const isFounder = canFounderManageRow(founder, row);
            const expanded = expandedMint === row.mint;
            return (
              <div
                key={row.mint}
                className="min-w-0 border-b border-border/50 last:border-b-0"
              >
                <div className="overflow-x-auto">
                  <div
                    className="grid min-w-[720px] cursor-pointer grid-cols-[minmax(12rem,1.4fr)_repeat(5,minmax(0,1fr))] px-4 py-3 text-sm transition hover:bg-white/5"
                    onClick={() => {
                      if (isFounder) {
                        setExpandedMint(expanded ? null : row.mint);
                      } else {
                        setSelected(row);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (isFounder) {
                          setExpandedMint(expanded ? null : row.mint);
                        } else {
                          setSelected(row);
                        }
                      }
                    }}
                    tabIndex={0}
                    role="button"
                    aria-expanded={isFounder ? expanded : undefined}
                    aria-label={
                      isFounder
                        ? `Open founder buyback for ${row.name}`
                        : `Open sales breakdown for ${row.name}`
                    }
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <TokenAvatar
                        imageUrl={row.imageUrl}
                        symbol={row.symbol}
                      />
                      <div className="min-w-0">
                        <p className="flex min-w-0 items-center gap-1.5 truncate font-medium text-foreground">
                          <span className="truncate">{row.name}</span>
                          {row.founderVerified ? (
                            <FounderVerifiedTick label="Founder Discord verified" />
                          ) : null}
                          {isFounder ? (
                            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-accent-cyan">
                              Founder
                            </span>
                          ) : null}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {row.symbol}
                          {isFounder ? (
                            <button
                              type="button"
                              className="ml-2 text-accent-cyan underline-offset-2 hover:underline"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelected(row);
                              }}
                            >
                              sales by draw
                            </button>
                          ) : null}
                        </p>
                      </div>
                    </div>
                    <div className="self-center text-right tabular-nums">
                      {formatTickets(row.totalTicketsSold)}
                      <span className="ml-1 text-xs text-muted">tickets</span>
                    </div>
                    <div className="self-center text-right tabular-nums">
                      {formatTokensHeld(row.tokensHeld)}
                    </div>
                    <div className="self-center text-right tabular-nums">
                      {formatMoney(currency, row.valueSol, row.valueUsd)}
                    </div>
                    <div className="self-center text-right tabular-nums text-accent-cyan">
                      {formatMoney(currency, row.buybackSol, row.buybackUsd)}
                    </div>
                    <div className="self-center text-right tabular-nums text-accent-gold">
                      {formatMoney(currency, row.savingSol, row.savingUsd)}
                    </div>
                  </div>
                </div>

                {isFounder && expanded ? (
                  <div className="min-w-0 max-w-full border-t border-border/40 px-3 py-4 sm:px-4">
                    <FounderBuybackPanel
                      row={row}
                      currency={currency}
                      onComplete={refreshAll}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      <section className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">
              Buyback activity
            </h2>
            <p className="mt-1 text-xs text-muted">
              Automated buybacks only — SOL paid by the founder, tokens sent from
              the vault. Manual buybacks before this system are not listed.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="rounded-lg border border-border px-2.5 py-1 text-xs text-muted hover:text-foreground"
          >
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-border bg-bg-elevated/70">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Project</th>
                <th className="px-4 py-3 font-medium">Sent</th>
                <th className="px-4 py-3 font-medium">Received</th>
                <th className="px-4 py-3 font-medium">Wallet</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-sm text-muted"
                  >
                    No automated buybacks yet.
                  </td>
                </tr>
              ) : (
                history.map((tx) => (
                  <tr
                    key={tx.id}
                    className="border-b border-border/50 last:border-b-0"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted">
                      {relativeTime(tx.completedAt ?? tx.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-medium text-foreground">
                        {tx.symbol}
                      </span>
                      <span className="ml-2 text-xs text-muted">
                        {tx.percent}%
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <a
                        href={solscanTxUrl(tx.solTxSignature)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold tabular-nums text-accent-cyan hover:underline"
                      >
                        {formatHistorySol(tx.solAmount)}
                      </a>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {tx.tokenTxSignature ? (
                        <a
                          href={solscanTxUrl(tx.tokenTxSignature)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold tabular-nums text-accent-gold hover:underline"
                        >
                          {formatHistoryTokens(tx.tokenAmount, tx.symbol)}
                        </a>
                      ) : (
                        <span className="tabular-nums text-muted">
                          {formatHistoryTokens(tx.tokenAmount, tx.symbol)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">
                      {shortenWallet(tx.buyerWallet)}
                    </td>
                    <td className="px-4 py-3 text-xs capitalize text-muted">
                      {tx.status === "completed"
                        ? "complete"
                        : tx.status === "paying" || tx.status === "processing"
                          ? "paying tokens…"
                          : tx.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {data ? (
        <p className="text-xs text-muted">
          Prices refresh about every minute. Cyan checkmarks mark projects with a
          founder Discord ID on file. Click a row for ticket sales by draw.
        </p>
      ) : null}

      {selected ? (
        <DrawBreakdownModal
          row={selected}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </div>
  );
}
