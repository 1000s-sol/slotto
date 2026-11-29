"use client";

import { useCallback, useEffect, useState } from "react";

type FounderMe = {
  ok?: boolean;
  loggedIn: boolean;
  hasDiscord: boolean;
  discordUsername: string | null;
  isGlobalFounder: boolean;
  managedMints: string[];
  projects: Array<{
    mint: string;
    symbol: string;
    name: string;
    slug: string | null;
    royaltiesWallet: string | null;
  }>;
};

export function FounderRoyaltiesPanel({
  mint,
  symbol,
  onWalletSaved,
}: {
  mint: string;
  symbol: string;
  onWalletSaved?: (wallet: string) => void;
}) {
  const [me, setMe] = useState<FounderMe | null>(null);
  const [walletInput, setWalletInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/founder/me", { cache: "no-store" });
      const json = (await res.json()) as FounderMe;
      setMe(json);
      const project = json.projects?.find((p) => p.mint === mint);
      if (project?.royaltiesWallet) {
        setWalletInput(project.royaltiesWallet);
      }
    } catch {
      setMe(null);
    }
  }, [mint]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const canManage =
    !!me?.hasDiscord &&
    (me.isGlobalFounder || me.managedMints.includes(mint));

  const current =
    me?.projects?.find((p) => p.mint === mint)?.royaltiesWallet ?? null;

  const save = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/founder/royalties-wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mint, wallet: walletInput.trim() }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        wallet?: string;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.wallet) {
        throw new Error(json.error || "Failed to save wallet");
      }
      setMessage("Project donation wallet saved.");
      onWalletSaved?.(json.wallet);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save wallet");
    } finally {
      setBusy(false);
    }
  };

  if (!me?.hasDiscord || !canManage) {
    return null;
  }

  return (
    <section className="rounded-2xl border border-accent-gold/30 bg-accent-gold/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-gold">
            Founder · {symbol} donation wallet
          </p>
          <p className="mt-1 text-sm text-muted">
            100% of chosen swap donations go to this wallet. You can edit it
            later.
          </p>
        </div>
        {!current ? (
          <span
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-950/40 px-2 py-0.5 text-xs font-bold text-amber-200"
            title="Project wallet required before swaps turn on"
          >
            !
          </span>
        ) : null}
      </div>

      <label className="mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted">
        Solana wallet
        <input
          type="text"
          value={walletInput}
          onChange={(e) => setWalletInput(e.target.value)}
          placeholder="Project royalties wallet address"
          spellCheck={false}
          className="mt-1 w-full rounded-lg border border-border bg-bg-deep px-3 py-2 text-sm font-normal normal-case tracking-normal text-foreground"
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !walletInput.trim()}
          onClick={() => void save()}
          className="rounded-lg bg-accent-gold px-3 py-1.5 text-xs font-semibold text-bg-deep disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Saving…" : current ? "Update wallet" : "Save wallet"}
        </button>
        {me.discordUsername ? (
          <span className="text-[11px] text-muted">
            Signed in as {me.discordUsername}
          </span>
        ) : null}
      </div>

      {message ? (
        <p className="mt-2 text-xs text-accent-cyan">{message}</p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
      {!current ? (
        <p className="mt-2 text-xs text-amber-100/90">
          Swaps for {symbol} stay disabled until this wallet is set.
        </p>
      ) : null}
    </section>
  );
}
