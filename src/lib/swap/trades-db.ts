import { prisma } from "@/lib/prisma";

export type RecordSwapTradeInput = {
  signature: string;
  wallet: string;
  inputMint: string;
  outputMint: string;
  inputSymbol: string;
  outputSymbol: string;
  inputAmount: string;
  outputAmount: string;
  royaltyMint?: string | null;
  royaltyAmount?: string | null;
  royaltyWallet?: string | null;
  projectMint?: string | null;
  platformFeeLamports: number;
  routeLabels?: string[];
};

export async function recordSwapTrade(
  input: RecordSwapTradeInput,
): Promise<boolean> {
  const signature = input.signature.trim();
  if (!signature) return false;
  const existing = await prisma.swapTrade.findUnique({
    where: { signature },
    select: { id: true },
  });
  if (existing) return false;

  await prisma.swapTrade.create({
    data: {
      signature,
      wallet: input.wallet.trim(),
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      inputSymbol: input.inputSymbol,
      outputSymbol: input.outputSymbol,
      inputAmount: input.inputAmount,
      outputAmount: input.outputAmount,
      royaltyMint: input.royaltyMint?.trim() || null,
      royaltyAmount: input.royaltyAmount?.trim() || null,
      royaltyWallet: input.royaltyWallet?.trim() || null,
      projectMint: input.projectMint?.trim() || null,
      platformFeeLamports: input.platformFeeLamports,
      routeLabels: input.routeLabels ?? [],
    },
  });
  return true;
}

export type SwapTradePublic = {
  signature: string;
  wallet: string;
  inputMint: string;
  outputMint: string;
  inputSymbol: string;
  outputSymbol: string;
  inputAmount: string;
  outputAmount: string;
  royaltyMint: string | null;
  royaltyAmount: string | null;
  projectMint: string | null;
  platformFeeLamports: number;
  createdAt: string;
};

export async function listSwapTrades(opts: {
  projectMint?: string | null;
  take?: number;
}): Promise<SwapTradePublic[]> {
  const take = Math.min(Math.max(opts.take ?? 40, 1), 100);
  const rows = await prisma.swapTrade.findMany({
    where: opts.projectMint
      ? { projectMint: opts.projectMint }
      : undefined,
    orderBy: { createdAt: "desc" },
    take,
  });
  return rows.map((r) => ({
    signature: r.signature,
    wallet: r.wallet,
    inputMint: r.inputMint,
    outputMint: r.outputMint,
    inputSymbol: r.inputSymbol,
    outputSymbol: r.outputSymbol,
    inputAmount: r.inputAmount,
    outputAmount: r.outputAmount,
    royaltyMint: r.royaltyMint,
    royaltyAmount: r.royaltyAmount,
    projectMint: r.projectMint,
    platformFeeLamports: r.platformFeeLamports,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Sum royalty base units for a project mint (string integer). */
export async function sumProjectRoyalties(
  projectMint: string,
): Promise<{ royaltyAmount: string; tradeCount: number }> {
  const rows = await prisma.swapTrade.findMany({
    where: {
      projectMint,
      royaltyAmount: { not: null },
    },
    select: { royaltyAmount: true },
  });
  let total = BigInt(0);
  for (const row of rows) {
    if (!row.royaltyAmount) continue;
    try {
      total += BigInt(row.royaltyAmount);
    } catch {
      /* skip bad row */
    }
  }
  return {
    royaltyAmount: total.toString(),
    tradeCount: rows.length,
  };
}
