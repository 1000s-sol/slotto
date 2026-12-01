import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Legacy Jupiter multi-ix build — retired to avoid Phantom malicious-dapp
 * warnings. Use POST /api/swap/lock + /confirm (buyback-style) instead.
 */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "Swap build retired — use /api/swap/lock then /api/swap/confirm (simple vault deposit)",
    },
    { status: 410 },
  );
}
