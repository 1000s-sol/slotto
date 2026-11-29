import { NextResponse } from "next/server";

import { lotteryRpcErrorText } from "@/lib/lottery/user-facing-error";
import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { loadFounderSession } from "@/lib/founder/access";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Broadcast a wallet-signed founder buyback transaction. */
export async function POST(request: Request) {
  const limited = rateLimit(`buyback-send:${clientIp(request)}`, 15, 60_000);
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
  if (raw.length < 64 || raw.length > 1232 * 2) {
    return NextResponse.json({ error: "Invalid transaction size" }, { status: 400 });
  }

  try {
    const signature = await withLotteryServerRpc(async (connection) => {
      return connection.sendRawTransaction(raw, {
        skipPreflight: false,
        preflightCommitment: "confirmed",
        maxRetries: 3,
      });
    });
    return NextResponse.json({ ok: true, signature });
  } catch (e) {
    return NextResponse.json(
      { error: lotteryRpcErrorText(e) },
      { status: 400 },
    );
  }
}
