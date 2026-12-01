import { NextResponse } from "next/server";

import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import {
  donationPercentToBps,
  parseDonationPercent,
} from "@/lib/swap/config";
import { buildSwapVersionedTransaction } from "@/lib/swap/build-swap-transaction";
import { resolveTradableSwapTokenByMint } from "@/lib/swap/royalties-wallets-db";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  userPublicKey?: string;
  inputMint?: string;
  outputMint?: string;
  amount?: string;
  donationPercent?: number | string;
  slippageBps?: number;
};

export async function POST(request: Request) {
  const limited = rateLimit(`swap-build:${clientIp(request)}`, 20, 60_000);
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

  const userPublicKey = (body.userPublicKey ?? "").trim();
  const inputMint = (body.inputMint ?? "").trim();
  const outputMint = (body.outputMint ?? "").trim();
  const amountRaw = (body.amount ?? "").trim();
  const slippageBps =
    typeof body.slippageBps === "number" && Number.isFinite(body.slippageBps)
      ? body.slippageBps
      : 100;
  const donationPercent = parseDonationPercent(body.donationPercent);
  const royaltiesBps = donationPercentToBps(donationPercent);

  const [input, output] = await Promise.all([
    resolveTradableSwapTokenByMint(inputMint),
    resolveTradableSwapTokenByMint(outputMint),
  ]);
  if (!userPublicKey || userPublicKey.length < 32) {
    return NextResponse.json({ error: "Invalid wallet" }, { status: 400 });
  }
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
    const built = await withLotteryServerRpc((connection) =>
      buildSwapVersionedTransaction({
        connection,
        userPublicKey,
        input,
        output,
        amount,
        royaltiesBps,
        slippageBps,
      }),
    );
    return NextResponse.json({
      ok: true,
      transaction: built.transactionBase64,
      plan: built.plan,
      donationPercent,
      inputSymbol: input.symbol,
      outputSymbol: output.symbol,
      inputDecimals: input.decimals,
      outputDecimals: output.decimals,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Build failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
