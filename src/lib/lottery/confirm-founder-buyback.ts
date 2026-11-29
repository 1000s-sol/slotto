import { randomUUID } from "node:crypto";

import { prisma } from "@/lib/prisma";

import type { BuybackQuotePayload } from "./buyback-quote";
import { ensureFounderBuybackPayoutsTable } from "./ensure-founder-buyback-payouts-table";
import { payoutBuybackTokens } from "./payout-buyback-tokens";
import { verifyBuybackSolPayment } from "./verify-buyback-sol-payment";

function isValidTxSignature(signature: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature);
}

type PayoutRow = {
  id: string;
  solTxSignature: string;
  tokenTxSignature: string | null;
  status: string;
  buyerWallet: string;
  mint: string;
  tokenAmountRaw: string;
  lamports: string;
  percent: number;
};

async function loadBySolTx(solTxSignature: string): Promise<PayoutRow | null> {
  const rows = await prisma.$queryRawUnsafe<PayoutRow[]>(
    `SELECT "id", "solTxSignature", "tokenTxSignature", "status", "buyerWallet",
            "mint", "tokenAmountRaw", "lamports", "percent"
     FROM "FounderBuybackPayout"
     WHERE "solTxSignature" = $1
     LIMIT 1`,
    solTxSignature,
  );
  return rows[0] ?? null;
}

async function claimForPayout(solTxSignature: string): Promise<PayoutRow | null> {
  const rows = await prisma.$queryRawUnsafe<PayoutRow[]>(
    `UPDATE "FounderBuybackPayout"
     SET "status" = 'paying'
     WHERE "solTxSignature" = $1
       AND "tokenTxSignature" IS NULL
       AND (
         "status" = 'processing'
         OR ("status" = 'paying' AND "createdAt" < NOW() - INTERVAL '2 minutes')
       )
     RETURNING "id", "solTxSignature", "tokenTxSignature", "status", "buyerWallet",
               "mint", "tokenAmountRaw", "lamports", "percent"`,
    solTxSignature,
  );
  return rows[0] ?? null;
}

async function completePayout(
  id: string,
  tokenTxSignature: string,
): Promise<void> {
  await prisma.$executeRawUnsafe(
    `UPDATE "FounderBuybackPayout"
     SET "tokenTxSignature" = $1, "status" = 'completed', "completedAt" = NOW()
     WHERE "id" = $2 AND "tokenTxSignature" IS NULL`,
    tokenTxSignature,
    id,
  );
}

async function runTokenPayout(row: PayoutRow, decimals: number): Promise<string> {
  const claimed = await claimForPayout(row.solTxSignature);
  if (!claimed) {
    const existing = await loadBySolTx(row.solTxSignature);
    if (existing?.tokenTxSignature) return existing.tokenTxSignature;
    throw new Error("Token payout already in progress — wait a few seconds and retry");
  }

  try {
    const tokenTxSignature = await payoutBuybackTokens({
      buyerWallet: claimed.buyerWallet,
      mint: claimed.mint,
      tokenAmountRaw: BigInt(claimed.tokenAmountRaw),
      decimals,
    });
    await completePayout(claimed.id, tokenTxSignature);
    return tokenTxSignature;
  } catch (e) {
    await prisma.$executeRawUnsafe(
      `UPDATE "FounderBuybackPayout"
       SET "status" = 'processing'
       WHERE "id" = $1 AND "status" = 'paying' AND "tokenTxSignature" IS NULL`,
      claimed.id,
    );
    throw e;
  }
}

export async function confirmFounderBuyback(opts: {
  discordId: string;
  quote: BuybackQuotePayload;
  solTxSignature: string;
}): Promise<{
  solTxSignature: string;
  tokenTxSignature: string;
  buybackSol: number;
  percent: number;
  mint: string;
}> {
  if (!isValidTxSignature(opts.solTxSignature)) {
    throw new Error("Invalid SOL transaction signature");
  }

  await ensureFounderBuybackPayoutsTable();

  const existing = await loadBySolTx(opts.solTxSignature);
  if (existing?.tokenTxSignature && existing.status === "completed") {
    return {
      solTxSignature: opts.solTxSignature,
      tokenTxSignature: existing.tokenTxSignature,
      buybackSol: opts.quote.buybackSol,
      percent: opts.quote.percent,
      mint: opts.quote.mint,
    };
  }
  if (existing && existing.buyerWallet !== opts.quote.buyer) {
    throw new Error("SOL payment wallet does not match this buyback quote");
  }
  if (existing && existing.mint !== opts.quote.mint) {
    throw new Error("SOL payment mint does not match this buyback quote");
  }

  if (!existing) {
    // Verify SOL before inserting — once inserted we must pay tokens.
    await verifyBuybackSolPayment({
      signature: opts.solTxSignature,
      fromWallet: opts.quote.buyer,
      lamports: BigInt(opts.quote.lamports),
    });

    try {
      await prisma.$executeRawUnsafe(
        `INSERT INTO "FounderBuybackPayout" (
           "id", "solTxSignature", "discordId", "buyerWallet", "mint",
           "tokenAmountRaw", "lamports", "percent", "symbol", "decimals", "status"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'processing')`,
        randomUUID(),
        opts.solTxSignature,
        opts.discordId,
        opts.quote.buyer,
        opts.quote.mint,
        opts.quote.tokenAmountRaw,
        opts.quote.lamports,
        opts.quote.percent,
        opts.quote.symbol,
        opts.quote.decimals,
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.includes("unique") && !msg.includes("23505") && !msg.includes("Unique")) {
        throw e;
      }
      // Concurrent insert — fall through to payout / completed load.
    }
  } else if (!existing.tokenTxSignature) {
    // Resume path: re-verify SOL before paying.
    await verifyBuybackSolPayment({
      signature: opts.solTxSignature,
      fromWallet: opts.quote.buyer,
      lamports: BigInt(opts.quote.lamports),
    });
  }

  const row = (await loadBySolTx(opts.solTxSignature))!;
  if (row.tokenTxSignature) {
    return {
      solTxSignature: opts.solTxSignature,
      tokenTxSignature: row.tokenTxSignature,
      buybackSol: opts.quote.buybackSol,
      percent: opts.quote.percent,
      mint: opts.quote.mint,
    };
  }

  const tokenTxSignature = await runTokenPayout(row, opts.quote.decimals);
  return {
    solTxSignature: opts.solTxSignature,
    tokenTxSignature,
    buybackSol: opts.quote.buybackSol,
    percent: opts.quote.percent,
    mint: opts.quote.mint,
  };
}
