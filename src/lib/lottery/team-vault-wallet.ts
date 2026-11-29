import fs from "node:fs";

import { Keypair, PublicKey } from "@solana/web3.js";
import bs58Mod from "bs58";

import { LOTTERY_TEAM_VAULT } from "./recipients";

const bs58 = (bs58Mod as { decode?: (s: string) => Uint8Array }).decode
  ? (bs58Mod as { decode: (s: string) => Uint8Array })
  : ((bs58Mod as { default: { decode: (s: string) => Uint8Array } }).default);

export type TeamVaultSignerStatus =
  | { configured: true; pubkey: string; keypair: Keypair }
  | {
      configured: false;
      reason: "missing" | "parse_failed" | "pubkey_mismatch";
      /** Present when a key loaded but did not match LOTTERY_TEAM_VAULT. */
      loadedPubkey?: string;
      expectedVault: string;
    };

function keypairFromSecretBytes(raw: Uint8Array): Keypair | null {
  try {
    if (raw.length === 64) return Keypair.fromSecretKey(raw);
    if (raw.length === 32) return Keypair.fromSeed(raw);
  } catch {
    return null;
  }
  return null;
}

function keypairFromJsonBytes(raw: unknown): Keypair | null {
  if (!Array.isArray(raw) || raw.length < 32) return null;
  const nums = raw.map((n) => Number(n));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  if (nums.length >= 64) {
    return keypairFromSecretBytes(Uint8Array.from(nums.slice(0, 64)));
  }
  return keypairFromSecretBytes(Uint8Array.from(nums.slice(0, 32)));
}

function keypairFromBase58(raw: string): Keypair | null {
  try {
    return keypairFromSecretBytes(bs58.decode(raw.trim()));
  } catch {
    return null;
  }
}

/** Accept JSON byte arrays, double-encoded JSON, or base58 secret keys. */
export function parseTeamVaultSecretKey(raw: string): Keypair | null {
  const s = raw.trim();
  if (!s) return null;

  try {
    let parsed: unknown = JSON.parse(s);
    // Vercel paste artifact: value stored as a JSON string of the array / base58.
    if (typeof parsed === "string") {
      const inner = parsed.trim();
      try {
        parsed = JSON.parse(inner);
      } catch {
        return keypairFromBase58(inner);
      }
    }
    if (Array.isArray(parsed)) {
      return keypairFromJsonBytes(parsed);
    }
  } catch {
    /* not JSON — try base58 */
  }

  return keypairFromBase58(s);
}

function loadKeypairFromEnvOrFile(
  inlineEnv: string | undefined,
  pathEnv: string | undefined,
): { keypair: Keypair | null; sawValue: boolean } {
  const inline = inlineEnv?.trim();
  if (inline) {
    return { keypair: parseTeamVaultSecretKey(inline), sawValue: true };
  }
  const path = pathEnv?.trim();
  if (!path) return { keypair: null, sawValue: false };
  try {
    const fileRaw = fs.readFileSync(path, "utf8");
    return { keypair: parseTeamVaultSecretKey(fileRaw), sawValue: true };
  } catch {
    return { keypair: null, sawValue: true };
  }
}

/**
 * Team vault authority used to co-sign founder buyback SPL transfers out.
 * Prefers LOTTERY_TEAM_VAULT_SECRET_KEY / LOTTERY_TEAM_VAULT_WALLET; falls back
 * to keeper keypair only when that keypair is the team vault pubkey.
 */
export function getTeamVaultSignerStatus(): TeamVaultSignerStatus {
  const expectedVault = LOTTERY_TEAM_VAULT;

  const dedicated = loadKeypairFromEnvOrFile(
    process.env.LOTTERY_TEAM_VAULT_SECRET_KEY,
    process.env.LOTTERY_TEAM_VAULT_WALLET,
  );
  if (dedicated.sawValue) {
    if (!dedicated.keypair) {
      console.error(
        "[team-vault] LOTTERY_TEAM_VAULT_SECRET_KEY / WALLET present but could not parse keypair",
      );
      return { configured: false, reason: "parse_failed", expectedVault };
    }
    const pubkey = dedicated.keypair.publicKey.toBase58();
    if (pubkey !== expectedVault) {
      console.error(
        "[team-vault] LOTTERY_TEAM_VAULT_SECRET_KEY pubkey does not match LOTTERY_TEAM_VAULT",
        pubkey,
        expectedVault,
      );
      return {
        configured: false,
        reason: "pubkey_mismatch",
        loadedPubkey: pubkey,
        expectedVault,
      };
    }
    return { configured: true, pubkey, keypair: dedicated.keypair };
  }

  const keeper = loadKeypairFromEnvOrFile(
    process.env.LOTTERY_KEEPER_SECRET_KEY,
    process.env.LOTTERY_KEEPER_WALLET?.trim() ||
      process.env.LOTTERY_TEST_WALLET?.trim() ||
      undefined,
  );
  if (keeper.keypair && keeper.keypair.publicKey.toBase58() === expectedVault) {
    return { configured: true, pubkey: expectedVault, keypair: keeper.keypair };
  }

  return { configured: false, reason: "missing", expectedVault };
}

export function loadTeamVaultKeypair(): Keypair | null {
  const status = getTeamVaultSignerStatus();
  return status.configured ? status.keypair : null;
}

export function teamVaultPubkey(): PublicKey {
  return new PublicKey(LOTTERY_TEAM_VAULT);
}

export function isTeamVaultSignerConfigured(): boolean {
  return getTeamVaultSignerStatus().configured;
}
