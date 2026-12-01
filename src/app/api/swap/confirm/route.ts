import { NextResponse } from "next/server";

import { lotteryRpcErrorText } from "@/lib/lottery/user-facing-error";
import { confirmSwapDeposit } from "@/lib/swap/confirm-swap";
import { parseSwapQuote } from "@/lib/swap/swap-quote";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  quoteToken?: string;
  payTxSignature?: string;
};

/** After simple vault deposit: verify on-chain, then vault runs Jupiter + payouts. */
export async function POST(request: Request) {
  const limited = rateLimit(`swap-confirm:${clientIp(request)}`, 15, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const quote = parseSwapQuote(body.quoteToken, { allowExpiredGrace: true });
  if (!quote) {
    return NextResponse.json(
      { error: "Quote expired or invalid — refresh and try again" },
      { status: 400 },
    );
  }

  const payTxSignature = (body.payTxSignature ?? "").trim();
  if (!payTxSignature) {
    return NextResponse.json(
      { error: "Missing payment signature" },
      { status: 400 },
    );
  }

  try {
    const result = await confirmSwapDeposit({ quote, payTxSignature });
    return NextResponse.json({
      ok: true,
      ...result,
      inputSymbol: quote.inputSymbol,
      outputSymbol: quote.outputSymbol,
      donationPercent: quote.donationPercent,
    });
  } catch (e) {
    return NextResponse.json(
      { error: lotteryRpcErrorText(e) },
      { status: 400 },
    );
  }
}
