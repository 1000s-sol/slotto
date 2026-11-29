import { prisma } from "@/lib/prisma";

import { ensureFounderBuybackPayoutsTable } from "./ensure-founder-buyback-payouts-table";

export type BuybackHistoryItem = {
  id: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  buyerWallet: string;
  mint: string;
  symbol: string;
  percent: number;
  /** Founder paid (SOL). */
  solLamports: string;
  solAmount: number;
  solTxSignature: string;
  /** Vault paid (project tokens). */
  tokenAmountRaw: string;
  tokenAmount: number;
  decimals: number;
  tokenTxSignature: string | null;
};

type Row = {
  id: string;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
  buyerWallet: string;
  mint: string;
  symbol: string | null;
  percent: number;
  lamports: string;
  tokenAmountRaw: string;
  decimals: number | null;
  solTxSignature: string;
  tokenTxSignature: string | null;
};

function uiFromRaw(raw: string, decimals: number): number {
  try {
    const n = BigInt(raw);
    if (decimals <= 0) return Number(n);
    const base = BigInt(10) ** BigInt(decimals);
    const whole = n / base;
    const frac = n % base;
    return Number(whole) + Number(frac) / Number(base);
  } catch {
    return 0;
  }
}

/** Automated founder buybacks only (manual pre-automation pays are not in this table). */
export async function fetchBuybackHistory(limit = 40): Promise<BuybackHistoryItem[]> {
  await ensureFounderBuybackPayoutsTable();
  const rows = await prisma.$queryRawUnsafe<Row[]>(
    `SELECT "id", "status", "createdAt", "completedAt", "buyerWallet", "mint", "symbol",
            "percent", "lamports", "tokenAmountRaw", "decimals", "solTxSignature", "tokenTxSignature"
     FROM "FounderBuybackPayout"
     WHERE "status" IN ('completed', 'processing', 'paying')
     ORDER BY "createdAt" DESC
     LIMIT $1`,
    Math.min(100, Math.max(1, limit)),
  );

  return rows.map((row) => {
    const decimals = row.decimals ?? 0;
    const solLamports = BigInt(row.lamports || "0");
    return {
      id: row.id,
      status: row.status,
      createdAt: new Date(row.createdAt).toISOString(),
      completedAt: row.completedAt
        ? new Date(row.completedAt).toISOString()
        : null,
      buyerWallet: row.buyerWallet,
      mint: row.mint,
      symbol: row.symbol?.trim() || row.mint.slice(0, 4),
      percent: row.percent,
      solLamports: row.lamports,
      solAmount: Number(solLamports) / 1e9,
      solTxSignature: row.solTxSignature,
      tokenAmountRaw: row.tokenAmountRaw,
      tokenAmount: uiFromRaw(row.tokenAmountRaw, decimals),
      decimals,
      tokenTxSignature: row.tokenTxSignature,
    };
  });
}
