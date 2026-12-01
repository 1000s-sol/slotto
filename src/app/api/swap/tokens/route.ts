import { NextResponse } from "next/server";

import { resolveTradableSwapTokens } from "@/lib/swap/royalties-wallets-db";

export const dynamic = "force-dynamic";

/**
 * Public trade list: SOL/USDC plus project tokens that already have a
 * royalties/donation wallet configured (founder-saved or env).
 */
export async function GET() {
  const tokens = await resolveTradableSwapTokens();
  return NextResponse.json({
    ok: true,
    tokens,
  });
}
