import { NextResponse } from "next/server";

import { SWAP_BASE_TOKENS } from "@/lib/swap/config";
import { resolveSwapProjectTokens } from "@/lib/swap/royalties-wallets-db";

export const dynamic = "force-dynamic";

/** Listed swap tokens with resolved (DB + env) royalties wallets. */
export async function GET() {
  const project = await resolveSwapProjectTokens();
  return NextResponse.json({
    ok: true,
    tokens: [...SWAP_BASE_TOKENS, ...project],
  });
}
