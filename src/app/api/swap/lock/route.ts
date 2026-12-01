import { NextResponse } from "next/server";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";

import { resolveMintTokenProgram } from "@/lib/lottery/mint-token-program";
import { LOTTERY_TEAM_VAULT } from "@/lib/lottery/recipients";
import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import {
  isTeamVaultSignerConfigured,
  teamVaultPubkey,
} from "@/lib/lottery/team-vault-wallet";
import {
  SWAP_PLATFORM_FEE_LAMPORTS,
} from "@/lib/swap/config";
import { resolveTradableSwapTokenByMint } from "@/lib/swap/royalties-wallets-db";
import { buildLockedSwapQuote } from "@/lib/swap/swap-quote";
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

function isValidPubkey(s: string): boolean {
  try {
    const pk = new PublicKey(s);
    return pk.toBase58() === s;
  } catch {
    return false;
  }
}

/** Lock an HMAC quote and return simple vault deposit instructions for Phantom. */
export async function POST(request: Request) {
  const limited = rateLimit(`swap-lock:${clientIp(request)}`, 30, 60_000);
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
          "Swap vault signer is not configured yet (LOTTERY_TEAM_VAULT_SECRET_KEY)",
      },
      { status: 503 },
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

  if (!userPublicKey || !isValidPubkey(userPublicKey)) {
    return NextResponse.json({ error: "Invalid wallet" }, { status: 400 });
  }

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

  let amount: bigint;
  try {
    amount = BigInt(amountRaw);
  } catch {
    return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
  }

  const locked = await buildLockedSwapQuote({
    user: userPublicKey,
    input,
    output,
    amount,
    donationPercent: body.donationPercent,
    slippageBps,
  });
  if (!locked.ok) {
    return NextResponse.json({ error: locked.error }, { status: 400 });
  }

  const q = locked.quote;
  let vaultAta: string | null = null;
  let tokenProgramId: string | null = null;
  if (q.payKind === "spl") {
    try {
      const resolved = await withLotteryServerRpc(async (connection) => {
        const mint = new PublicKey(q.inputMint);
        const program = await resolveMintTokenProgram(connection, mint);
        if (!program) return null;
        const ata = getAssociatedTokenAddressSync(
          mint,
          teamVaultPubkey(),
          false,
          program,
        );
        return { vaultAta: ata.toBase58(), tokenProgramId: program.toBase58() };
      });
      vaultAta = resolved?.vaultAta ?? null;
      tokenProgramId = resolved?.tokenProgramId ?? null;
    } catch {
      /* confirm will still verify */
    }
  }

  return NextResponse.json({
    ok: true,
    quoteToken: locked.token,
    vault: LOTTERY_TEAM_VAULT,
    vaultAta,
    tokenProgramId,
    platformFeeLamports: SWAP_PLATFORM_FEE_LAMPORTS,
    payKind: q.payKind,
    payLamports: q.payLamports,
    payTokenRaw: q.payTokenRaw,
    inputMint: q.inputMint,
    outputMint: q.outputMint,
    inputSymbol: q.inputSymbol,
    outputSymbol: q.outputSymbol,
    inputDecimals: q.inputDecimals,
    outputDecimals: q.outputDecimals,
    amount: q.amount,
    donationPercent: q.donationPercent,
    jupiterInAmount: q.jupiterInAmount,
    userOutAmount: q.userOutAmount,
    royaltyAmount: q.royaltyAmount,
    royaltySide: q.royaltySide,
    royaltyMint: q.royaltyMint,
    royaltyWallet: q.royaltyWallet,
    routeLabels: q.routeLabels,
    exp: q.exp,
  });
}
