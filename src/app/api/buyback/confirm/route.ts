import { NextResponse } from "next/server";

import {
  founderCanManageMint,
  loadFounderSession,
} from "@/lib/founder/access";
import { confirmFounderBuyback } from "@/lib/lottery/confirm-founder-buyback";
import { parseBuybackQuote } from "@/lib/lottery/buyback-quote";
import { lotteryRpcErrorText } from "@/lib/lottery/user-facing-error";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  quoteToken?: string;
  solTxSignature?: string;
};

/** After founder SOL payment: verify on-chain, then vault pays tokens (cashout-style). */
export async function POST(request: Request) {
  const limited = rateLimit(`buyback-confirm:${clientIp(request)}`, 15, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const session = await loadFounderSession();
  if (!session.loggedIn || !session.hasDiscord || !session.discordId) {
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

  const quote = parseBuybackQuote(body.quoteToken, { allowExpiredGrace: true });
  if (!quote) {
    return NextResponse.json(
      { error: "Quote expired or invalid — refresh and try again" },
      { status: 400 },
    );
  }

  const project = await prisma.project.findFirst({
    where: { tokenMint: quote.mint },
    select: { slug: true },
  });
  if (!founderCanManageMint(session, quote.mint, project?.slug)) {
    return NextResponse.json(
      { error: "Not authorized for this project" },
      { status: 403 },
    );
  }

  const solTxSignature = (body.solTxSignature ?? "").trim();
  if (!solTxSignature) {
    return NextResponse.json(
      { error: "Missing SOL payment signature" },
      { status: 400 },
    );
  }

  try {
    const result = await confirmFounderBuyback({
      discordId: session.discordId,
      quote,
      solTxSignature,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json(
      { error: lotteryRpcErrorText(e) },
      { status: 400 },
    );
  }
}
