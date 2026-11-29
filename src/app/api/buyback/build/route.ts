import { NextResponse } from "next/server";

import {
  founderCanManageMint,
  loadFounderSession,
} from "@/lib/founder/access";
import { buildFounderBuybackTransaction } from "@/lib/lottery/build-buyback-transaction";
import { parseBuybackQuote } from "@/lib/lottery/buyback-quote";
import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import { lotteryRpcErrorText } from "@/lib/lottery/user-facing-error";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  quoteToken?: string;
};

export async function POST(request: Request) {
  const limited = rateLimit(`buyback-build:${clientIp(request)}`, 15, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const session = await loadFounderSession();
  if (!session.loggedIn || !session.hasDiscord) {
    return NextResponse.json(
      { error: "Connect Discord as the project founder" },
      { status: 401 },
    );
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const quote = parseBuybackQuote(body.quoteToken);
  if (!quote) {
    return NextResponse.json(
      { error: "Quote expired or invalid — refresh and try again" },
      { status: 400 },
    );
  }

  if (!founderCanManageMint(session, quote.mint)) {
    return NextResponse.json(
      { error: "Not authorized for this project" },
      { status: 403 },
    );
  }

  try {
    const built = await withLotteryServerRpc((connection) =>
      buildFounderBuybackTransaction({ connection, quote }),
    );
    return NextResponse.json({
      ok: true,
      transaction: built.transactionBase64,
      quote: built.quote,
    });
  } catch (e) {
    return NextResponse.json(
      { error: lotteryRpcErrorText(e) },
      { status: 400 },
    );
  }
}
