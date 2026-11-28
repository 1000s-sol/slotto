import { NextResponse } from "next/server";

import { swapTokenByMint } from "@/lib/swap/config";
import { recordSwapTrade } from "@/lib/swap/trades-db";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

type Body = {
  signature?: string;
  wallet?: string;
  inputMint?: string;
  outputMint?: string;
  inputAmount?: string;
  outputAmount?: string;
  royaltyMint?: string | null;
  royaltyAmount?: string | null;
  royaltyWallet?: string | null;
  platformFeeLamports?: number;
  routeLabels?: string[];
};

export async function POST(request: Request) {
  const limited = rateLimit(`swap-record:${clientIp(request)}`, 30, 60_000);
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

  const signature = (body.signature ?? "").trim();
  const wallet = (body.wallet ?? "").trim();
  const inputMint = (body.inputMint ?? "").trim();
  const outputMint = (body.outputMint ?? "").trim();
  const inputAmount = (body.inputAmount ?? "").trim();
  const outputAmount = (body.outputAmount ?? "").trim();
  const input = swapTokenByMint(inputMint);
  const output = swapTokenByMint(outputMint);

  if (!signature || signature.length < 32 || !wallet) {
    return NextResponse.json({ error: "Invalid signature or wallet" }, { status: 400 });
  }
  if (!input || !output || !inputAmount || !outputAmount) {
    return NextResponse.json({ error: "Invalid trade fields" }, { status: 400 });
  }

  const royaltyMint = body.royaltyMint?.trim() || null;
  const project =
    (royaltyMint && swapTokenByMint(royaltyMint)?.kind === "project"
      ? swapTokenByMint(royaltyMint)
      : null) ||
    (input.kind === "project" ? input : null) ||
    (output.kind === "project" ? output : null);

  try {
    const recorded = await recordSwapTrade({
      signature,
      wallet,
      inputMint,
      outputMint,
      inputSymbol: input.symbol,
      outputSymbol: output.symbol,
      inputAmount,
      outputAmount,
      royaltyMint,
      royaltyAmount: body.royaltyAmount?.trim() || null,
      royaltyWallet: body.royaltyWallet?.trim() || null,
      projectMint: project?.mint ?? null,
      platformFeeLamports:
        typeof body.platformFeeLamports === "number"
          ? body.platformFeeLamports
          : 0,
      routeLabels: Array.isArray(body.routeLabels) ? body.routeLabels : [],
    });
    return NextResponse.json({ ok: true, recorded });
  } catch (e) {
    const message = e instanceof Error ? e.message : "record failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
