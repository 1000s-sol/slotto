import { PublicKey } from "@solana/web3.js";

import { ensureProjectRoyaltiesWalletColumn } from "@/lib/ensure-project-royalties-wallet-column";
import { prisma } from "@/lib/prisma";
import {
  royaltiesWalletEnv,
  SWAP_BASE_TOKENS,
  SWAP_PROJECT_TOKENS,
  swapTokenByMint,
  type SwapToken,
} from "@/lib/swap/config";

export function isValidSolanaAddress(raw: string): boolean {
  try {
    // Accept any decodeable pubkey (incl. multisig / PDA destinations).
    // eslint-disable-next-line no-new
    new PublicKey(raw.trim());
    return raw.trim().length >= 32;
  } catch {
    return false;
  }
}

/** DB wallet by mint, if any. */
export async function fetchRoyaltiesWalletsByMint(): Promise<Map<string, string>> {
  await ensureProjectRoyaltiesWalletColumn();
  const rows = (await prisma.$queryRawUnsafe(
    `
      SELECT "tokenMint", "royaltiesWallet"
      FROM "Project"
      WHERE "tokenMint" IS NOT NULL
        AND "royaltiesWallet" IS NOT NULL
        AND BTRIM("royaltiesWallet") <> ''
    `,
  )) as Array<{ tokenMint: string | null; royaltiesWallet: string | null }>;

  const out = new Map<string, string>();
  for (const row of rows) {
    const mint = row.tokenMint?.trim();
    const wallet = row.royaltiesWallet?.trim();
    if (mint && wallet) out.set(mint, wallet);
  }
  return out;
}

/**
 * Env fallback + DB override (founder-set wallet wins).
 */
export async function resolveSwapProjectTokens(): Promise<SwapToken[]> {
  const dbWallets = await fetchRoyaltiesWalletsByMint();
  return SWAP_PROJECT_TOKENS.map((t) => {
    const fromDb = dbWallets.get(t.mint);
    const fromEnv = royaltiesWalletEnv(t.symbol);
    return {
      ...t,
      royaltiesWallet: fromDb || fromEnv || "",
    };
  });
}

export async function resolveSwapTokenByMint(
  mint: string,
): Promise<SwapToken | undefined> {
  const base = SWAP_BASE_TOKENS.find((t) => t.mint === mint);
  if (base) return base;
  const list = await resolveSwapProjectTokens();
  const project = list.find((t) => t.mint === mint);
  if (project) return project;
  return swapTokenByMint(mint);
}

export async function setProjectRoyaltiesWallet(opts: {
  mint: string;
  wallet: string;
}): Promise<{ ok: true; wallet: string } | { ok: false; error: string }> {
  const mint = opts.mint.trim();
  const wallet = opts.wallet.trim();
  if (!mint) return { ok: false, error: "Missing mint" };
  if (!isValidSolanaAddress(wallet)) {
    return { ok: false, error: "Invalid Solana wallet address" };
  }

  await ensureProjectRoyaltiesWalletColumn();

  const exists = await prisma.project.count({
    where: { tokenMint: mint },
  });
  if (exists === 0) {
    return {
      ok: false,
      error: "No project listing found for this token mint",
    };
  }

  await prisma.$executeRawUnsafe(
    `
      UPDATE "Project"
      SET "royaltiesWallet" = $1, "updatedAt" = NOW()
      WHERE "tokenMint" = $2
    `,
    wallet,
    mint,
  );
  return { ok: true, wallet };
}

export async function getProjectRoyaltiesWallet(
  mint: string,
): Promise<string | null> {
  const dbWallets = await fetchRoyaltiesWalletsByMint();
  const fromDb = dbWallets.get(mint.trim());
  if (fromDb) return fromDb;
  const token = SWAP_PROJECT_TOKENS.find((t) => t.mint === mint.trim());
  const fromEnv = token ? royaltiesWalletEnv(token.symbol) : "";
  return fromEnv || null;
}
