import { NextResponse } from "next/server";

import { fetchBuybackHistory } from "@/lib/lottery/buyback-history";
import { lotteryRpcErrorText } from "@/lib/lottery/user-facing-error";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limitRaw = Number(url.searchParams.get("limit") ?? "40");
    const limit = Number.isFinite(limitRaw) ? limitRaw : 40;
    const transactions = await fetchBuybackHistory(limit);
    return NextResponse.json({
      ok: true,
      transactions,
      updatedAt: new Date().toISOString(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: lotteryRpcErrorText(e) || "Failed to load buyback history" },
      { status: 500 },
    );
  }
}
