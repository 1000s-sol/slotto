import { NextResponse } from "next/server";

import { swapTokenByMint } from "@/lib/swap/config";
import { defaultSwapProjectMint } from "@/lib/swap/market";
import {
  listSwapTrades,
  sumProjectRoyalties,
} from "@/lib/swap/trades-db";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = rateLimit(`swap-history:${clientIp(request)}`, 60, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const url = new URL(request.url);
  const mint =
    url.searchParams.get("mint")?.trim() || defaultSwapProjectMint();
  const take = parseInt(url.searchParams.get("take") ?? "40", 10);
  const token = swapTokenByMint(mint);

  try {
    const [trades, royalties] = await Promise.all([
      listSwapTrades({
        projectMint: mint,
        take: Number.isFinite(take) ? take : 40,
      }),
      sumProjectRoyalties(mint),
    ]);
    return NextResponse.json({
      ok: true,
      mint,
      symbol: token?.symbol ?? null,
      decimals: token?.decimals ?? null,
      royaltiesBps: token?.royaltiesBps ?? null,
      totalRoyaltyAmount: royalties.royaltyAmount,
      royaltyTradeCount: royalties.tradeCount,
      trades,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "history failed";
    // Table may not exist until db push — keep page usable.
    return NextResponse.json({
      ok: true,
      mint,
      symbol: token?.symbol ?? null,
      decimals: token?.decimals ?? null,
      royaltiesBps: token?.royaltiesBps ?? null,
      totalRoyaltyAmount: "0",
      royaltyTradeCount: 0,
      trades: [],
      warning: message,
    });
  }
}
