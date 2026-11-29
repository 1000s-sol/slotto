import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** @deprecated Co-signed buybacks removed — use SOL payment + /api/buyback/confirm. */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "Buyback no longer broadcasts a co-signed transaction. Pay SOL, then POST /api/buyback/confirm.",
    },
    { status: 410 },
  );
}
