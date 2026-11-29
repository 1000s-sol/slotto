"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { signIn } from "next-auth/react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { DiscordLogo } from "@/components/discord-logo";
import { XLogo } from "@/components/x-logo";
import {
  consumePendingWalletLink,
  linkProfileWalletClient,
  markPendingWalletLink,
} from "@/lib/link-profile-wallet-client";
import type { SocialProfile, WalletSocialPublic } from "@/lib/social-profile-url";
import { buildWalletUnlinkMessage } from "@/lib/wallet-verify-message";

function shortenAddress(address: string) {
  if (address.length <= 12) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

type ProfileMe = {
  loggedIn: boolean;
  profile: {
    social: WalletSocialPublic;
    wallets?: string[];
  } | null;
};

type Cluster = {
  social: WalletSocialPublic | null;
  wallets: string[];
};

function AccountAvatar({ profile, size = 28 }: { profile: SocialProfile; size?: number }) {
  const [failed, setFailed] = useState(false);
  const letter = profile.username.slice(0, 1).toUpperCase();

  if (!profile.avatarUrl || failed) {
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-surface text-[10px] font-bold text-foreground ring-1 ring-border"
        style={{ width: size, height: size }}
      >
        {letter}
      </span>
    );
  }

  return (
    <img
      src={profile.avatarUrl}
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-full object-cover ring-1 ring-white/30"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

const menuPanelClass =
  "z-[200] w-full max-w-[min(22rem,calc(100dvw-1.5rem))] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border-2 border-[#c5ddff]/80 bg-gradient-to-b from-[#1d5ed4] to-[#14398f] p-4 text-left shadow-[0_16px_40px_rgba(6,20,56,0.55)]";

export function WalletConnectButton({
  variant = "default",
}: {
  /** Kept for existing call sites. Disconnect lives in the account menu. */
  variant?: "default" | "toolbar";
}) {
  void variant;
  const { publicKey, disconnect, connecting, connected, signMessage } = useWallet();
  const { setVisible } = useWalletModal();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [menuTop, setMenuTop] = useState(0);
  const [social, setSocial] = useState<WalletSocialPublic | null>(null);
  const [sessionSocial, setSessionSocial] = useState<WalletSocialPublic | null>(null);
  const [linkedWallets, setLinkedWallets] = useState<string[]>([]);
  const [sessionLoggedIn, setSessionLoggedIn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkHint, setLinkHint] = useState<string | null>(null);
  const address = publicKey?.toBase58() ?? null;

  const walletLinked = !!(address && linkedWallets.includes(address));
  const hasSessionSocial = !!(
    sessionSocial?.discord ||
    sessionSocial?.x ||
    social?.discord ||
    social?.x
  );
  const needsWalletLink =
    !!address &&
    connected &&
    sessionLoggedIn &&
    hasSessionSocial &&
    !walletLinked;

  const refresh = useCallback(async () => {
    try {
      const [meRes, clusterRes] = await Promise.all([
        fetch("/api/profile/me", { cache: "no-store" }),
        address
          ? fetch(`/api/profile/wallet/cluster?wallet=${encodeURIComponent(address)}`, {
              cache: "no-store",
            })
          : Promise.resolve(null),
      ]);
      const me = (await meRes.json()) as ProfileMe;
      const cluster = clusterRes ? ((await clusterRes.json()) as Cluster) : null;
      setSessionLoggedIn(!!me.loggedIn);
      setSessionSocial(me.profile?.social ?? null);

      const sessionWallets = me.profile?.wallets ?? [];
      const clusterWallets = cluster?.wallets ?? [];
      const wallets = [...new Set([...sessionWallets, ...clusterWallets])];
      setLinkedWallets(wallets);

      const walletSocial = cluster?.social;
      const thisWalletLinked = !!(
        address && wallets.includes(address)
      );
      if (thisWalletLinked && walletSocial) {
        setSocial(walletSocial);
      } else if (me.profile?.social) {
        setSocial(me.profile.social);
      } else {
        setSocial(walletSocial ?? { discord: null, x: null });
      }
    } catch {
      setSocial({ discord: null, x: null });
      setSessionSocial(null);
      setLinkedWallets([]);
      setSessionLoggedIn(false);
    }
  }, [address]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthError = params.get("error");
    if (!oauthError) return;
    setError(decodeURIComponent(oauthError).replace(/_/g, " "));
    setOpen(true);
  }, []);

  useEffect(() => {
    if (consumePendingWalletLink()) {
      setOpen(true);
      setLinkHint(
        "Discord/X is connected. Sign once to link this wallet so your name shows on ticket tables.",
      );
    }
  }, []);

  useEffect(() => {
    if (!needsWalletLink || !connected) return;
    setLinkHint((prev) =>
      prev ??
      "Sign once to link this wallet — ticket tables only show your name after linking.",
    );
  }, [needsWalletLink, connected]);

  const updateMenuPos = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = Math.min(
      r.bottom + 10,
      Math.max(8, window.innerHeight - 120),
    );
    setMenuTop(top);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refresh();
    updateMenuPos();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointer = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("resize", updateMenuPos);
    window.addEventListener("scroll", updateMenuPos, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("resize", updateMenuPos);
      window.removeEventListener("scroll", updateMenuPos, true);
    };
  }, [open, refresh, updateMenuPos]);

  const face = social?.discord ?? social?.x ?? null;

  const label = useMemo(() => {
    if (connecting) return "Connecting…";
    // Prefer Discord/X even when a wallet is connected (mobile often connects wallet first).
    if (social?.discord) return social.discord.username;
    if (social?.x) return `@${social.x.username}`;
    if (connected && address) return shortenAddress(address);
    return "Connect wallet";
  }, [address, connected, connecting, social]);

  const connectWallet = useCallback(() => {
    setOpen(false);
    setVisible(true);
  }, [setVisible]);

  const connectSocial = async (provider: "discord" | "twitter") => {
    setError(null);
    setBusy(provider);
    try {
      if (connected && address) markPendingWalletLink();
      const callbackUrl = window.location.href;
      await signIn(provider, { callbackUrl });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
      setBusy(null);
    }
  };

  const linkThisWallet = async () => {
    if (!address || !signMessage) {
      setError(
        signMessage
          ? "Connect a wallet first"
          : "This wallet app can’t sign messages on mobile — try Phantom / Solflare in-app browser, or link from desktop.",
      );
      return;
    }
    setError(null);
    setBusy("link");
    try {
      const result = await linkProfileWalletClient(address, signMessage);
      if (!result.ok) {
        setError(result.reason);
        return;
      }
      setLinkHint(
        result.merged
          ? "Wallet linked — profiles merged. Your name will show on ticket tables."
          : "Wallet linked. Your name will show on ticket tables.",
      );
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const unlink = async (provider: "discord" | "twitter") => {
    setError(null);
    setBusy(provider);
    try {
      const res = await fetch("/api/profile/social/unlink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const json = (await res.json()) as { ok?: boolean; reason?: string };
      if (!json.ok) {
        setError(json.reason ?? "Could not disconnect");
        return;
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disconnect");
    } finally {
      setBusy(null);
    }
  };

  const unlinkLinkedWallet = async (target: string) => {
    setError(null);
    setBusy(target);
    try {
      const send = async (extra?: { signer: string; message: string; signature: string }) => {
        const res = await fetch("/api/profile/wallet/unlink", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wallet: target, ...extra }),
        });
        return { res, json: (await res.json()) as { ok?: boolean; reason?: string } };
      };

      const first = await send();
      if (first.json.ok) {
        await refresh();
        return;
      }
      if (first.res.status === 401 && address && signMessage) {
        const message = buildWalletUnlinkMessage(address, target);
        const sig = await signMessage(new TextEncoder().encode(message));
        const bs58 = (await import("bs58")).default;
        const second = await send({
          signer: address,
          message,
          signature: bs58.encode(sig),
        });
        if (!second.json.ok) {
          setError(second.json.reason ?? "Could not unlink wallet");
          return;
        }
        await refresh();
        return;
      }
      setError(first.json.reason ?? "Could not unlink wallet");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not unlink wallet");
    } finally {
      setBusy(null);
    }
  };

  const maxMenuHeight = `min(75dvh, calc(100dvh - ${Math.max(menuTop, 8)}px - 0.75rem - env(safe-area-inset-bottom, 0px)))`;

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title={address ?? "Account"}
        disabled={connecting}
        onClick={() => setOpen((v) => !v)}
        className={
          connected || face
            ? "inline-flex h-11 max-w-full items-center gap-2 rounded-xl border border-border bg-surface/60 px-3 text-left shadow-sm transition hover:border-accent-purple/40 hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
            : "inline-flex h-11 max-w-full items-center gap-2 rounded-xl bg-gradient-to-r from-accent-purple to-accent-blue px-4 text-sm font-semibold text-white shadow-md shadow-accent-purple/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
        }
      >
        {face ? <AccountAvatar profile={face} /> : null}
        <span
          className={`truncate text-sm font-semibold ${
            connected && !face ? "font-mono" : ""
          }`}
        >
          {label}
        </span>
        {needsWalletLink ? (
          <span
            className="h-2 w-2 shrink-0 rounded-full bg-accent-gold"
            title="Wallet not linked yet"
            aria-hidden
          />
        ) : null}
        <span className="flex shrink-0 items-center" aria-hidden>
          <svg
            viewBox="0 0 20 20"
            className={`h-4 w-4 text-current transition ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 7.5 10 12.5 15 7.5" />
          </svg>
        </span>
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          className={`fixed left-3 right-3 ${menuPanelClass} sm:left-auto sm:right-[max(0.75rem,env(safe-area-inset-right,0px))] sm:w-[min(22rem,calc(100dvw-1.5rem))]`}
          style={{
            top: menuTop,
            maxHeight: maxMenuHeight,
          }}
        >
          {face ? (
            <div className="mb-3 flex items-center gap-3">
              <AccountAvatar profile={face} size={48} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {social?.discord?.username ?? `@${social?.x?.username}`}
                </p>
                <p className="text-xs text-muted">
                  {walletLinked
                    ? "Wallet linked to this profile"
                    : needsWalletLink
                      ? "Social connected — wallet not linked yet"
                      : "Account"}
                </p>
              </div>
            </div>
          ) : null}

          {needsWalletLink ? (
            <div className="mb-3 rounded-xl border border-accent-gold/40 bg-accent-gold/10 px-3 py-3">
              <p className="text-xs leading-snug text-white">
                {linkHint ??
                  "Link this wallet so your Discord/X name appears on ticket tables."}
              </p>
              <button
                type="button"
                disabled={busy === "link" || !signMessage}
                onClick={() => void linkThisWallet()}
                className="mt-2 w-full rounded-xl bg-accent-gold px-3 py-2.5 text-sm font-semibold text-bg-deep disabled:opacity-50"
              >
                {busy === "link"
                  ? "Approve in wallet…"
                  : !signMessage
                    ? "Wallet can’t sign here"
                    : "Link this wallet"}
              </button>
            </div>
          ) : null}

          <div className="space-y-3">
            <SocialAccountRow
              name="Discord"
              profile={social?.discord ?? null}
              busy={busy === "discord"}
              tone="discord"
              onConnect={() => void connectSocial("discord")}
              onDisconnect={() => void unlink("discord")}
            />
            <SocialAccountRow
              name="X"
              profile={social?.x ?? null}
              busy={busy === "twitter"}
              tone="x"
              onConnect={() => void connectSocial("twitter")}
              onDisconnect={() => void unlink("twitter")}
            />
          </div>

          <div className="mt-4 border-t border-[#c5ddff]/45 pt-4">
            <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wide text-muted">
              <WalletGlyph />
              Wallets on this account
            </p>
            {linkedWallets.length > 0 ? (
              <ul className="mt-2 space-y-1.5">
                {linkedWallets.map((w) => (
                  <li
                    key={w}
                    className="flex items-center gap-3 rounded-xl border border-white/15 bg-white/10 px-3 py-2.5"
                  >
                    <WalletGlyph />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-white" title={w}>
                      {shortenAddress(w)}
                      {w === address ? (
                        <span className="ml-2 font-sans text-[10px] font-semibold uppercase tracking-wide text-accent-gold">
                          Connected
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      disabled={busy === w}
                      onClick={() => void unlinkLinkedWallet(w)}
                      className="shrink-0 text-[11px] font-semibold text-red-300 hover:text-red-200 disabled:opacity-50"
                    >
                      Unlink
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-muted">No wallets linked yet.</p>
            )}
            <div className="mt-3 flex gap-2">
              {connected && address ? (
                <>
                  <button
                    type="button"
                    className="flex-1 rounded-xl border border-white/25 px-3 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
                    onClick={connectWallet}
                  >
                    Change wallet
                  </button>
                  <button
                    type="button"
                    className="flex-1 rounded-xl border border-white/25 px-3 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
                    onClick={() => {
                      disconnect().catch(() => undefined);
                      setOpen(false);
                    }}
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="w-full rounded-xl bg-gradient-to-r from-accent-purple to-accent-blue px-3 py-3 text-sm font-semibold text-white"
                  onClick={connectWallet}
                >
                  {connecting ? "Connecting…" : "Connect wallet"}
                </button>
              )}
            </div>
          </div>

          {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function WalletGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-accent-gold" fill="none" aria-hidden>
      <rect x="3" y="6" width="18" height="13" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M3 10h18" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="16.5" cy="14.5" r="1" fill="currentColor" />
    </svg>
  );
}

function SocialAccountRow({
  name,
  profile,
  busy,
  tone,
  onConnect,
  onDisconnect,
}: {
  name: string;
  profile: SocialProfile | null;
  busy: boolean;
  tone: "discord" | "x";
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const label = profile ? (tone === "x" ? `@${profile.username}` : profile.username) : name;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-white/10 px-3 py-3">
      <span
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${
          tone === "discord" ? "bg-[#5865F2]" : "bg-black ring-1 ring-white/20"
        }`}
      >
        {tone === "discord" ? (
          <DiscordLogo size={20} variant="white" />
        ) : (
          <XLogo size={16} variant="white" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          {profile ? <AccountAvatar profile={profile} size={22} /> : null}
          <span className="truncate text-sm font-semibold text-white">{label}</span>
        </span>
        <span className={`mt-0.5 block text-[10px] font-semibold uppercase tracking-wide ${profile ? "text-accent-cyan" : "text-muted"}`}>
          {profile ? "Connected" : "Not connected"}
        </span>
      </span>
      {profile ? (
        <button
          type="button"
          disabled={busy}
          onClick={onDisconnect}
          className="shrink-0 text-[11px] font-semibold text-muted hover:text-white disabled:opacity-50"
        >
          Disconnect
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={onConnect}
          className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-bg-deep disabled:opacity-50"
        >
          {busy ? "…" : "Connect"}
        </button>
      )}
    </div>
  );
}
