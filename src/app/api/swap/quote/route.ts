import { NextResponse } from "next/server";

import {
  donationPercentToBps,
  parseDonationPercent,
  SWAP_PLATFORM_FEE_LAMPORTS,
} from "@/lib/swap/config";
import { planSwapQuote } from "@/lib/swap/jupiter";
import { resolveTradableSwapTokenByMint } from "@/lib/swap/royalties-wallets-db";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = rateLimit(`swap-quote:${clientIp(request)}`, 60, 60_000);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limited.retryAfter) } },
    );
  }

  const url = new URL(request.url);
  const inputMint = (url.searchParams.get("inputMint") ?? "").trim();
  const outputMint = (url.searchParams.get("outputMint") ?? "").trim();
  const amountRaw = (url.searchParams.get("amount") ?? "").trim();
  const slippageBps = parseInt(url.searchParams.get("slippageBps") ?? "100", 10);
  const donationPercent = parseDonationPercent(
    url.searchParams.get("donationPercent"),
  );
  const royaltiesBps = donationPercentToBps(donationPercent);

  const [input, output] = await Promise.all([
    resolveTradableSwapTokenByMint(inputMint),
    resolveTradableSwapTokenByMint(outputMint),
  ]);
  if (!input || !output) {
    return NextResponse.json(
      {
        error:
          "Token not available to trade yet — project donation wallet not set",
      },
      { status: 400 },
    );
  }
  if (input.mint === output.mint) {
    return NextResponse.json({ error: "Choose two different tokens" }, { status: 400 });
  }

  let amount: bigint;
  try {
    amount = BigInt(amountRaw);
  } catch {
    return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
  }
  if (amount <= BigInt(0)) {
    return NextResponse.json({ error: "Amount must be positive" }, { status: 400 });
  }

  try {
    const plan = await planSwapQuote({
      input,
      output,
      amount,
      platformFeeLamports: SWAP_PLATFORM_FEE_LAMPORTS,
      royaltiesBps,
      slippageBps: Number.isFinite(slippageBps) ? slippageBps : 100,
    });
    return NextResponse.json({
      ok: true,
      inputSymbol: input.symbol,
      outputSymbol: output.symbol,
      inputDecimals: input.decimals,
      outputDecimals: output.decimals,
      donationPercent,
      ...plan,
      // Keep quote payload for the build step (client echoes it back).
      quote: plan.quote,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Quote failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
