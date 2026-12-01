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

export function tokenHasRoyaltiesWallet(token: SwapToken): boolean {
  return Boolean(token.royaltiesWallet?.trim());
}

/**
 * Env fallback + DB override (founder-set wallet wins).
 * Pass `tradableOnly` for the public swap UI / quote path — only tokens where
 * a founder has saved a royalties wallet on the Project row.
 */
export async function resolveSwapProjectTokens(opts?: {
  tradableOnly?: boolean;
}): Promise<SwapToken[]> {
  const dbWallets = await fetchRoyaltiesWalletsByMint();
  const out: SwapToken[] = [];
  for (const t of SWAP_PROJECT_TOKENS) {
    const fromDb = dbWallets.get(t.mint);
    if (opts?.tradableOnly && !fromDb) continue;
    const fromEnv = royaltiesWalletEnv(t.symbol);
    out.push({
      ...t,
      royaltiesWallet: fromDb || fromEnv || "",
    });
  }
  return out;
}

/** Base legs + project tokens that are live for public trading. */
export async function resolveTradableSwapTokens(): Promise<SwapToken[]> {
  const project = await resolveSwapProjectTokens({ tradableOnly: true });
  return [...SWAP_BASE_TOKENS, ...project];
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

/**
 * Resolve a mint for quoting/building. Project tokens need a founder-saved
 * royalties wallet before end users can trade them.
 */
export async function resolveTradableSwapTokenByMint(
  mint: string,
): Promise<SwapToken | undefined> {
  const key = mint.trim();
  const base = SWAP_BASE_TOKENS.find((t) => t.mint === key);
  if (base) return base;

  const dbWallets = await fetchRoyaltiesWalletsByMint();
  const fromDb = dbWallets.get(key);
  if (!fromDb) return undefined;

  const list = await resolveSwapProjectTokens();
  return list.find((t) => t.mint === key);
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
