"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type FounderProject = {
  mint: string;
  symbol: string;
  name: string;
  slug: string | null;
  royaltiesWallet: string | null;
};

type FounderMe = {
  ok?: boolean;
  loggedIn: boolean;
  hasDiscord: boolean;
  discordUsername: string | null;
  isGlobalFounder: boolean;
  managedMints: string[];
  projects: FounderProject[];
};

export function FounderRoyaltiesPanel({
  preferredMint,
  onWalletSaved,
}: {
  /** Prefer selecting this mint when present in the founder list. */
  preferredMint?: string;
  onWalletSaved?: (mint: string, wallet: string) => void;
}) {
  const [me, setMe] = useState<FounderMe | null>(null);
  const [selectedMint, setSelectedMint] = useState<string>("");
  const [walletInput, setWalletInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const projects = me?.projects ?? [];

  const selected = useMemo(
    () => projects.find((p) => p.mint === selectedMint) ?? null,
    [projects, selectedMint],
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/founder/me", { cache: "no-store" });
      const json = (await res.json()) as FounderMe;
      setMe(json);
      const list = json.projects ?? [];
      setSelectedMint((prev) => {
        if (prev && list.some((p) => p.mint === prev)) return prev;
        if (preferredMint && list.some((p) => p.mint === preferredMint)) {
          return preferredMint;
        }
        return list[0]?.mint ?? "";
      });
    } catch {
      setMe(null);
    }
  }, [preferredMint]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!selected) {
      setWalletInput("");
      return;
    }
    setWalletInput(selected.royaltiesWallet ?? "");
    setMessage(null);
    setError(null);
  }, [selected?.mint, selected?.royaltiesWallet]);

  const canManage =
    !!me?.hasDiscord &&
    projects.length > 0 &&
    (me.isGlobalFounder ||
      (!!selectedMint && me.managedMints.includes(selectedMint)));

  if (!me?.hasDiscord || !canManage || !selected) {
    return null;
  }

  const current = selected.royaltiesWallet?.trim() || null;

  const save = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/founder/royalties-wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mint: selected.mint, wallet: walletInput.trim() }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        wallet?: string;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.wallet) {
        throw new Error(json.error || "Failed to save wallet");
      }
      setMessage("Project donation wallet saved — token is now tradable.");
      onWalletSaved?.(selected.mint, json.wallet);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save wallet");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-accent-gold/30 bg-accent-gold/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-gold">
            Founder · donation wallet
          </p>
          <p className="mt-1 text-sm text-muted">
            Save a royalties wallet to list your token on Swap. End users only
            see tokens with a wallet set. 100% of chosen swap donations go here.
          </p>
        </div>
        {!current ? (
          <span
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-950/40 px-2 py-0.5 text-xs font-bold text-amber-200"
            title="Project wallet required before swaps turn on"
          >
            Not listed
          </span>
        ) : (
          <span className="inline-flex items-center rounded-md border border-accent-cyan/40 bg-accent-cyan/10 px-2 py-0.5 text-xs font-bold text-accent-cyan">
            Tradable
          </span>
        )}
      </div>

      <label className="mt-3 block text-[11px] font-semibold uppercase tracking-wide text-muted">
        Your project token
        <select
          value={selected.mint}
          onChange={(e) => setSelectedMint(e.target.value)}
          className="mt-1 w-full rounded-lg border border-border bg-bg-deep px-3 py-2 text-sm font-semibold normal-case tracking-normal text-foreground"
        >
          {projects.map((p) => (
            <option key={p.mint} value={p.mint}>
              {p.symbol}
              {p.royaltiesWallet?.trim() ? "" : " · needs wallet"}
            </option>
          ))}
        </select>
      </label>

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
          {selected.symbol} stays hidden from Swap until this wallet is set.
        </p>
      ) : null}
    </section>
  );
}
