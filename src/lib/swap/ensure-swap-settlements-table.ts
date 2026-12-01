import { prisma } from "@/lib/prisma";

let tableReady: Promise<void> | null = null;

/** Idempotent — creates the swap settlement ledger if not migrated yet. */
export function ensureSwapSettlementsTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "SwapSettlement" (
          "id" TEXT NOT NULL,
          "payTxSignature" TEXT NOT NULL,
          "settleTxSignature" TEXT,
          "userWallet" TEXT NOT NULL,
          "inputMint" TEXT NOT NULL,
          "outputMint" TEXT NOT NULL,
          "amount" TEXT NOT NULL,
          "jupiterInAmount" TEXT NOT NULL,
          "userOutAmount" TEXT NOT NULL,
          "donationPercent" INTEGER NOT NULL,
          "status" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "completedAt" TIMESTAMP(3),
          CONSTRAINT "SwapSettlement_pkey" PRIMARY KEY ("id")
        )
      `);
      await prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS "SwapSettlement_payTxSignature_key"
          ON "SwapSettlement"("payTxSignature")
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "SwapSettlement_userWallet_status_idx"
          ON "SwapSettlement"("userWallet", "status")
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "SwapSettlement_createdAt_idx"
          ON "SwapSettlement"("createdAt" DESC)
      `);
    })().catch((e) => {
      tableReady = null;
      console.warn("[swap] ensure settlements table failed:", e);
      throw e;
    });
  }
  return tableReady;
}
