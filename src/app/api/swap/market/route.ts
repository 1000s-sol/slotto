import { NextResponse } from "next/server";

import { swapTokenByMint } from "@/lib/swap/config";
import { defaultSwapProjectMint, fetchSwapMarket } from "@/lib/swap/market";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = rateLimit(`swap-market:${clientIp(request)}`, 60, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const mint =
    new URL(request.url).searchParams.get("mint")?.trim() ||
    defaultSwapProjectMint();
  if (!swapTokenByMint(mint) || swapTokenByMint(mint)?.kind !== "project") {
    return NextResponse.json(
      { error: "Not a listed project token" },
      { status: 400 },
    );
  }

  const market = await fetchSwapMarket(mint);
  return NextResponse.json(
    { ok: true, market },
    {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120",
      },
    },
  );
}
