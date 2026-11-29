import { prisma } from "@/lib/prisma";

let tableReady: Promise<void> | null = null;

/** Idempotent — creates the payout ledger if Neon has not been db-pushed yet. */
export function ensureFounderBuybackPayoutsTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "FounderBuybackPayout" (
          "id" TEXT NOT NULL,
          "solTxSignature" TEXT NOT NULL,
          "tokenTxSignature" TEXT,
          "discordId" TEXT NOT NULL,
          "buyerWallet" TEXT NOT NULL,
          "mint" TEXT NOT NULL,
          "tokenAmountRaw" TEXT NOT NULL,
          "lamports" TEXT NOT NULL,
          "percent" INTEGER NOT NULL,
          "symbol" TEXT,
          "decimals" INTEGER,
          "status" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "completedAt" TIMESTAMP(3),
          CONSTRAINT "FounderBuybackPayout_pkey" PRIMARY KEY ("id")
        )
      `);
      await prisma.$executeRawUnsafe(`
        ALTER TABLE "FounderBuybackPayout"
          ADD COLUMN IF NOT EXISTS "symbol" TEXT
      `);
      await prisma.$executeRawUnsafe(`
        ALTER TABLE "FounderBuybackPayout"
          ADD COLUMN IF NOT EXISTS "decimals" INTEGER
      `);
      await prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS "FounderBuybackPayout_solTxSignature_key"
          ON "FounderBuybackPayout"("solTxSignature")
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "FounderBuybackPayout_discordId_status_idx"
          ON "FounderBuybackPayout"("discordId", "status")
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "FounderBuybackPayout_createdAt_idx"
          ON "FounderBuybackPayout"("createdAt" DESC)
      `);
    })().catch((e) => {
      tableReady = null;
      console.warn("[founder-buyback] ensure table failed:", e);
      throw e;
    });
  }
  return tableReady;
}
