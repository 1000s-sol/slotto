import { NextResponse } from "next/server";

import { loadFounderSession } from "@/lib/founder/access";
import { validateBuybackSolRelayTransaction } from "@/lib/lottery/validate-buyback-sol-relay";
import { lotteryRpcErrorText } from "@/lib/lottery/user-facing-error";
import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Broadcast founder SOL payment to the team vault (not the lottery allowlist). */
export async function POST(request: Request) {
  const limited = rateLimit(`buyback-send-sol:${clientIp(request)}`, 20, 60_000);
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

  let transactionB64: string;
  try {
    const body = (await request.json()) as { transaction?: string };
    transactionB64 = (body.transaction ?? "").trim();
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!transactionB64) {
    return NextResponse.json({ error: "Missing transaction" }, { status: 400 });
  }

  let raw: Buffer;
  try {
    raw = Buffer.from(transactionB64, "base64");
  } catch {
    return NextResponse.json({ error: "Invalid base64" }, { status: 400 });
  }

  const validated = validateBuybackSolRelayTransaction(raw);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  try {
    const signature = await withLotteryServerRpc((connection) =>
      connection.sendRawTransaction(raw, {
        skipPreflight: true,
        maxRetries: 3,
      }),
    );
    return NextResponse.json({ ok: true, signature });
  } catch (e) {
    return NextResponse.json(
      { error: lotteryRpcErrorText(e).slice(0, 500) || "send failed" },
      { status: 500 },
    );
  }
}
