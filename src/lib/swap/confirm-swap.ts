import { randomUUID } from "node:crypto";

import { notifyDiscordSwapTrade } from "@/lib/discord-ticket-bot/post-swap-trade";
import { prisma } from "@/lib/prisma";
import { ensureSwapSettlementsTable } from "@/lib/swap/ensure-swap-settlements-table";
import { executeVaultSwap } from "@/lib/swap/execute-vault-swap";
import { recordSwapTrade } from "@/lib/swap/trades-db";
import type { SwapQuotePayload } from "@/lib/swap/swap-quote";
import { verifySwapPayment } from "@/lib/swap/verify-swap-payment";

function projectMintFromQuote(quote: SwapQuotePayload): string | null {
  if (quote.royaltyMint?.trim()) return quote.royaltyMint.trim();
  if (quote.royaltySide === "input") return quote.inputMint;
  if (quote.royaltySide === "output") return quote.outputMint;
  return null;
}

async function fireSwapDiscordNotify(opts: {
  quote: SwapQuotePayload;
  settleTxSignature: string;
  userOutAmount: string;
}): Promise<void> {
  const projectMint = projectMintFromQuote(opts.quote);
  try {
    await notifyDiscordSwapTrade({
      signature: opts.settleTxSignature,
      wallet: opts.quote.user,
      inputMint: opts.quote.inputMint,
      outputMint: opts.quote.outputMint,
      inputSymbol: opts.quote.inputSymbol,
      outputSymbol: opts.quote.outputSymbol,
      inputAmount: opts.quote.amount,
      outputAmount: opts.userOutAmount,
      inputDecimals: opts.quote.inputDecimals,
      outputDecimals: opts.quote.outputDecimals,
      royaltyMint: opts.quote.royaltyMint,
      royaltyAmount: opts.quote.royaltyAmount,
      royaltySymbol: opts.quote.royaltyMint
        ? opts.quote.royaltySide === "input"
          ? opts.quote.inputSymbol
          : opts.quote.outputSymbol
        : null,
      royaltyDecimals:
        opts.quote.royaltySide === "input"
          ? opts.quote.inputDecimals
          : opts.quote.outputDecimals,
      donationPercent: opts.quote.donationPercent,
      projectMint,
    });
  } catch (e) {
    console.warn(
      "[swap] discord notify failed:",
      e instanceof Error ? e.message : e,
    );
  }
}

function isValidTxSignature(signature: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature);
}

type SettlementRow = {
  id: string;
  payTxSignature: string;
  settleTxSignature: string | null;
  status: string;
  userWallet: string;
  userOutAmount: string;
};

async function loadByPayTx(payTxSignature: string): Promise<SettlementRow | null> {
  const rows = await prisma.$queryRawUnsafe<SettlementRow[]>(
    `SELECT "id", "payTxSignature", "settleTxSignature", "status", "userWallet",
            "userOutAmount"
     FROM "SwapSettlement"
     WHERE "payTxSignature" = $1
     LIMIT 1`,
    payTxSignature,
  );
  return rows[0] ?? null;
}

async function claimForSettle(payTxSignature: string): Promise<SettlementRow | null> {
  const rows = await prisma.$queryRawUnsafe<SettlementRow[]>(
    `UPDATE "SwapSettlement"
     SET "status" = 'settling'
     WHERE "payTxSignature" = $1
       AND "settleTxSignature" IS NULL
       AND (
         "status" = 'processing'
         OR ("status" = 'settling' AND "createdAt" < NOW() - INTERVAL '2 minutes')
       )
     RETURNING "id", "payTxSignature", "settleTxSignature", "status", "userWallet",
               "userOutAmount"`,
    payTxSignature,
  );
  return rows[0] ?? null;
}

async function completeSettle(
  id: string,
  settleTxSignature: string,
  userOutAmount: string,
): Promise<void> {
  await prisma.$executeRawUnsafe(
    `UPDATE "SwapSettlement"
     SET "settleTxSignature" = $1,
         "userOutAmount" = $2,
         "status" = 'completed',
         "completedAt" = NOW()
     WHERE "id" = $3 AND "settleTxSignature" IS NULL`,
    settleTxSignature,
    userOutAmount,
    id,
  );
}

export async function confirmSwapDeposit(opts: {
  quote: SwapQuotePayload;
  payTxSignature: string;
}): Promise<{
  payTxSignature: string;
  settleTxSignature: string;
  userOutAmount: string;
}> {
  const payTxSignature = opts.payTxSignature.trim();
  if (!isValidTxSignature(payTxSignature)) {
    throw new Error("Invalid payment signature");
  }

  await ensureSwapSettlementsTable();

  const existing = await loadByPayTx(payTxSignature);
  if (existing?.settleTxSignature) {
    await fireSwapDiscordNotify({
      quote: opts.quote,
      settleTxSignature: existing.settleTxSignature,
      userOutAmount: existing.userOutAmount || opts.quote.userOutAmount,
    });
    return {
      payTxSignature,
      settleTxSignature: existing.settleTxSignature,
      userOutAmount: existing.userOutAmount || opts.quote.userOutAmount,
    };
  }

  await verifySwapPayment({
    signature: payTxSignature,
    quote: opts.quote,
  });

  if (!existing) {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "SwapSettlement" (
         "id", "payTxSignature", "settleTxSignature", "userWallet",
         "inputMint", "outputMint", "amount", "jupiterInAmount",
         "userOutAmount", "donationPercent", "status", "createdAt"
       ) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,'processing',NOW())
       ON CONFLICT ("payTxSignature") DO NOTHING`,
      randomUUID(),
      payTxSignature,
      opts.quote.user,
      opts.quote.inputMint,
      opts.quote.outputMint,
      opts.quote.amount,
      opts.quote.jupiterInAmount,
      opts.quote.userOutAmount,
      opts.quote.donationPercent,
    );
  }

  const claimed = await claimForSettle(payTxSignature);
  if (!claimed) {
    const again = await loadByPayTx(payTxSignature);
    if (again?.settleTxSignature) {
      await fireSwapDiscordNotify({
        quote: opts.quote,
        settleTxSignature: again.settleTxSignature,
        userOutAmount: again.userOutAmount || opts.quote.userOutAmount,
      });
      return {
        payTxSignature,
        settleTxSignature: again.settleTxSignature,
        userOutAmount: again.userOutAmount || opts.quote.userOutAmount,
      };
    }
    throw new Error("Swap settlement already in progress — wait a few seconds and retry");
  }

  try {
    const settled = await executeVaultSwap(opts.quote);
    await completeSettle(
      claimed.id,
      settled.settleTxSignature,
      settled.userOutAmount,
    );

    const projectMint = projectMintFromQuote(opts.quote);

    await recordSwapTrade({
      signature: settled.settleTxSignature,
      wallet: opts.quote.user,
      inputMint: opts.quote.inputMint,
      outputMint: opts.quote.outputMint,
      inputSymbol: opts.quote.inputSymbol,
      outputSymbol: opts.quote.outputSymbol,
      inputAmount: opts.quote.amount,
      outputAmount: settled.userOutAmount,
      royaltyMint: opts.quote.royaltyMint,
      royaltyAmount: opts.quote.royaltyAmount,
      royaltyWallet: opts.quote.royaltyWallet,
      projectMint,
      platformFeeLamports: opts.quote.platformFeeLamports,
      routeLabels: opts.quote.routeLabels,
    });

    await fireSwapDiscordNotify({
      quote: opts.quote,
      settleTxSignature: settled.settleTxSignature,
      userOutAmount: settled.userOutAmount,
    });

    return {
      payTxSignature,
      settleTxSignature: settled.settleTxSignature,
      userOutAmount: settled.userOutAmount,
    };
  } catch (e) {
    await prisma.$executeRawUnsafe(
      `UPDATE "SwapSettlement"
       SET "status" = 'processing'
       WHERE "id" = $1 AND "status" = 'settling' AND "settleTxSignature" IS NULL`,
      claimed.id,
    );
    throw e;
  }
}
