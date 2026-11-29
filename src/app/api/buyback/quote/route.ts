import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";

import {
  founderCanManageMint,
  loadFounderSession,
} from "@/lib/founder/access";
import {
  buildFounderBuybackQuote,
  clampBuybackPercent,
} from "@/lib/lottery/buyback-quote";
import { LOTTERY_TEAM_VAULT } from "@/lib/lottery/recipients";
import { isTeamVaultSignerConfigured } from "@/lib/lottery/team-vault-wallet";
import { prisma } from "@/lib/prisma";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  mint?: string;
  buyer?: string;
  percent?: number | string;
};

function isValidPubkey(s: string): boolean {
  try {
    const pk = new PublicKey(s);
    return pk.toBase58() === s;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const limited = rateLimit(`buyback-quote:${clientIp(request)}`, 30, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  if (!isTeamVaultSignerConfigured()) {
    return NextResponse.json(
      {
        error:
          "Buyback vault signer is not configured yet (LOTTERY_TEAM_VAULT_SECRET_KEY)",
      },
      { status: 503 },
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

  const mint = (body.mint ?? "").trim();
  const buyer = (body.buyer ?? "").trim();
  const percent = clampBuybackPercent(body.percent);

  if (!mint || !isValidPubkey(mint)) {
    return NextResponse.json({ error: "Invalid mint" }, { status: 400 });
  }
  if (!buyer || !isValidPubkey(buyer)) {
    return NextResponse.json({ error: "Invalid buyer wallet" }, { status: 400 });
  }

  // Resolve slug from Project.tokenMint so non-swap tokens (e.g. UAS) authorize.
  const project = await prisma.project.findFirst({
    where: { tokenMint: mint },
    select: { slug: true },
  });
  if (!founderCanManageMint(session, mint, project?.slug)) {
    return NextResponse.json(
      { error: "Not authorized for this project" },
      { status: 403 },
    );
  }

  try {
    const result = await buildFounderBuybackQuote({ mint, buyer, percent });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      quoteToken: result.token,
      quote: result.quote,
      teamVault: LOTTERY_TEAM_VAULT,
      symbol: result.row.symbol,
      name: result.row.name,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Quote failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
