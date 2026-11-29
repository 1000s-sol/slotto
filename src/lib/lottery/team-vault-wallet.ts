import fs from "node:fs";

import { Keypair, PublicKey } from "@solana/web3.js";

import { LOTTERY_TEAM_VAULT } from "./recipients";

function keypairFromJsonBytes(raw: number[]): Keypair | null {
  if (!Array.isArray(raw) || raw.length < 64) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  } catch {
    return null;
  }
}

function loadKeypairFromEnvOrFile(
  inlineEnv: string | undefined,
  pathEnv: string | undefined,
): Keypair | null {
  const inline = inlineEnv?.trim();
  if (inline) {
    try {
      const parsed = JSON.parse(inline) as number[];
      const kp = keypairFromJsonBytes(parsed);
      if (kp) return kp;
    } catch {
      /* fall through */
    }
  }
  const path = pathEnv?.trim();
  if (!path) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(path, "utf8")) as number[];
    return keypairFromJsonBytes(raw);
  } catch {
    return null;
  }
}

/**
 * Team vault authority used to co-sign founder buyback SPL transfers out.
 * Prefers LOTTERY_TEAM_VAULT_SECRET_KEY / LOTTERY_TEAM_VAULT_WALLET; falls back
 * to keeper keypair only when that keypair is the team vault pubkey.
 */
export function loadTeamVaultKeypair(): Keypair | null {
  const dedicated = loadKeypairFromEnvOrFile(
    process.env.LOTTERY_TEAM_VAULT_SECRET_KEY,
    process.env.LOTTERY_TEAM_VAULT_WALLET,
  );
  if (dedicated) {
    if (dedicated.publicKey.toBase58() !== LOTTERY_TEAM_VAULT) {
      console.error(
        "[team-vault] LOTTERY_TEAM_VAULT_SECRET_KEY pubkey does not match LOTTERY_TEAM_VAULT",
        dedicated.publicKey.toBase58(),
        LOTTERY_TEAM_VAULT,
      );
      return null;
    }
    return dedicated;
  }

  const keeperInline = process.env.LOTTERY_KEEPER_SECRET_KEY;
  const keeperPath =
    process.env.LOTTERY_KEEPER_WALLET?.trim() ||
    process.env.LOTTERY_TEST_WALLET?.trim() ||
    undefined;
  const keeper = loadKeypairFromEnvOrFile(keeperInline, keeperPath);
  if (keeper && keeper.publicKey.toBase58() === LOTTERY_TEAM_VAULT) {
    return keeper;
  }
  return null;
}

export function teamVaultPubkey(): PublicKey {
  return new PublicKey(LOTTERY_TEAM_VAULT);
}

export function isTeamVaultSignerConfigured(): boolean {
  return loadTeamVaultKeypair() != null;
}
