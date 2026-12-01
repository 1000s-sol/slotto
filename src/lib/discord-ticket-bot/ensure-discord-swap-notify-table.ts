import { prisma } from "@/lib/prisma";

let tableReady: Promise<void> | null = null;

/** Idempotency ledger: one Discord blast per swap settle signature. */
export function ensureDiscordSwapNotifyTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "DiscordSwapTradeNotify" (
          "signature" TEXT NOT NULL,
          "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "DiscordSwapTradeNotify_pkey" PRIMARY KEY ("signature")
        )
      `);
    })().catch((e) => {
      tableReady = null;
      console.warn("[discord swap] ensure notify table failed:", e);
      throw e;
    });
  }
  return tableReady;
}
