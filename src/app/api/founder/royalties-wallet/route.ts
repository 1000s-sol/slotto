import { NextResponse } from "next/server";

import {
  founderCanManageMint,
  loadFounderSession,
} from "@/lib/founder/access";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { setProjectRoyaltiesWallet } from "@/lib/swap/royalties-wallets-db";

export const dynamic = "force-dynamic";

type Body = {
  mint?: string;
  wallet?: string;
};

export async function POST(request: Request) {
  const limited = rateLimit(
    `founder-royalties:${clientIp(request)}`,
    20,
    60_000,
  );
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const session = await loadFounderSession();
  if (!session.loggedIn) {
    return NextResponse.json(
      { error: "Connect Discord to manage the project wallet" },
      { status: 401 },
    );
  }
  if (!session.hasDiscord) {
    return NextResponse.json(
      { error: "Connect Discord to manage the project wallet" },
      { status: 401 },
    );
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const mint = (body.mint ?? "").trim();
  const wallet = (body.wallet ?? "").trim();
  if (!mint || !wallet) {
    return NextResponse.json(
      { error: "mint and wallet are required" },
      { status: 400 },
    );
  }

  if (!founderCanManageMint(session, mint)) {
    return NextResponse.json(
      { error: "Not authorized for this project" },
      { status: 403 },
    );
  }

  const result = await setProjectRoyaltiesWallet({ mint, wallet });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ ok: true, mint, wallet: result.wallet });
}
