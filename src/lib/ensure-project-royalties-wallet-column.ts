import { prisma } from "@/lib/prisma";

let ready: Promise<void> | null = null;

/**
 * Idempotent — adds Project.royaltiesWallet if Neon has not been db-pushed yet.
 */
export function ensureProjectRoyaltiesWalletColumn(): Promise<void> {
  if (!ready) {
    ready = prisma
      .$executeRawUnsafe(`
        ALTER TABLE "Project"
          ADD COLUMN IF NOT EXISTS "royaltiesWallet" TEXT
      `)
      .then(() => undefined)
      .catch((e) => {
        ready = null;
        console.warn("[royalties-wallet] ensure column failed:", e);
        throw e;
      });
  }
  return ready;
}
