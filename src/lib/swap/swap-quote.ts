import { createHmac, timingSafeEqual } from "node:crypto";

import {
  donationPercentToBps,
  parseDonationPercent,
  SWAP_PLATFORM_FEE_LAMPORTS,
  type SwapDonationPercent,
  type SwapToken,
} from "@/lib/swap/config";
import { planSwapQuote, type SwapFeePlan } from "@/lib/swap/jupiter";
import { WRAPPED_SOL_MINT } from "@/lib/token-usd-prices";

export const SWAP_QUOTE_TTL_MS = 120_000;
/** After deposit is sent, honor the locked quote longer for confirm retries. */
export const SWAP_QUOTE_CONFIRM_GRACE_MS = 30 * 60_000;

export type SwapPayKind = "sol" | "spl";

export type SwapQuotePayload = {
  user: string;
  inputMint: string;
  outputMint: string;
  inputSymbol: string;
  outputSymbol: string;
  inputDecimals: number;
  outputDecimals: number;
  /** Full user input before input-side royalty. */
  amount: string;
  donationPercent: SwapDonationPercent;
  royaltiesBps: number;
  jupiterInAmount: string;
  expectedOut: string;
  userOutAmount: string;
  royaltyAmount: string;
  royaltyMint: string | null;
  royaltyWallet: string | null;
  royaltySide: "input" | "output" | null;
  platformFeeLamports: number;
  payKind: SwapPayKind;
  /** Native SOL lamports user must send to vault (swap SOL + fee, or fee-only for SPL pay). */
  payLamports: string;
  /** SPL raw amount user must send to vault (full `amount` when payKind=spl). */
  payTokenRaw: string | null;
  routeLabels: string[];
  exp: number;
};

function getSecret(): string {
  const s =
    process.env.AUTH_SECRET?.trim() ||
    process.env.ADMIN_DASHBOARD_SECRET?.trim() ||
    "";
  if (s.length < 16) {
    throw new Error("AUTH_SECRET or ADMIN_DASHBOARD_SECRET (16+ chars) required");
  }
  return s;
}

function hmac(payload: string): string {
  return createHmac("sha256", getSecret()).update(payload).digest("hex");
}

function safeEq(a: string, b: string): boolean {
  const aa = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (aa.length !== bb.length) return false;
  try {
    return timingSafeEqual(aa, bb);
  } catch {
    return false;
  }
}

export function signSwapQuote(payload: SwapQuotePayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${hmac(body)}`;
}

export function parseSwapQuote(
  token: string | undefined,
  opts?: { allowExpiredGrace?: boolean },
): SwapQuotePayload | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;
  if (!safeEq(sig, hmac(body))) return null;
  try {
    const json = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as SwapQuotePayload;
    if (
      !json.user ||
      !json.inputMint ||
      !json.outputMint ||
      !json.amount ||
      !json.jupiterInAmount ||
      !json.payLamports
    ) {
      return null;
    }
    if (!Number.isFinite(json.exp)) return null;
    const deadline = opts?.allowExpiredGrace
      ? json.exp + SWAP_QUOTE_CONFIRM_GRACE_MS
      : json.exp;
    if (Date.now() > deadline) return null;
    return json;
  } catch {
    return null;
  }
}

export function isWrappedSolMint(mint: string): boolean {
  return mint.trim() === WRAPPED_SOL_MINT;
}

export async function buildLockedSwapQuote(opts: {
  user: string;
  input: SwapToken;
  output: SwapToken;
  amount: bigint;
  donationPercent: number | string | null | undefined;
  slippageBps?: number;
}): Promise<
  | { ok: true; quote: SwapQuotePayload; token: string; plan: SwapFeePlan }
  | { ok: false; error: string }
> {
  const user = opts.user.trim();
  if (!user) return { ok: false, error: "Missing wallet" };
  if (opts.amount <= BigInt(0)) return { ok: false, error: "Amount must be positive" };
  if (opts.input.mint === opts.output.mint) {
    return { ok: false, error: "Choose two different tokens" };
  }
  if (opts.input.kind !== "project" && opts.output.kind !== "project") {
    return { ok: false, error: "Select a project token — donation is required" };
  }

  const donationPercent = parseDonationPercent(opts.donationPercent);
  const royaltiesBps = donationPercentToBps(donationPercent);

  let plan: SwapFeePlan;
  try {
    plan = await planSwapQuote({
      input: opts.input,
      output: opts.output,
      amount: opts.amount,
      platformFeeLamports: SWAP_PLATFORM_FEE_LAMPORTS,
      royaltiesBps,
      slippageBps: opts.slippageBps,
    });
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Quote failed",
    };
  }

  if (
    plan.royaltySide &&
    BigInt(plan.royaltyAmount) > BigInt(0) &&
    !plan.royaltyWallet
  ) {
    return { ok: false, error: "Project donation wallet is not configured yet" };
  }

  const paySolInput = isWrappedSolMint(opts.input.mint);
  const platformFee = BigInt(SWAP_PLATFORM_FEE_LAMPORTS);
  const jupiterIn = BigInt(plan.jupiterInAmount);

  let payKind: SwapPayKind;
  let payLamports: bigint;
  let payTokenRaw: string | null;

  if (paySolInput) {
    // User deposits native SOL covering Jupiter in + platform fee.
    payKind = "sol";
    payLamports = jupiterIn + platformFee;
    payTokenRaw = null;
  } else {
    // Full SPL amount to vault; separate SOL fee transfer.
    payKind = "spl";
    payLamports = platformFee;
    payTokenRaw = opts.amount.toString();
  }

  if (payLamports <= BigInt(0)) {
    return { ok: false, error: "Invalid payment amount" };
  }

  const quote: SwapQuotePayload = {
    user,
    inputMint: opts.input.mint,
    outputMint: opts.output.mint,
    inputSymbol: opts.input.symbol,
    outputSymbol: opts.output.symbol,
    inputDecimals: opts.input.decimals,
    outputDecimals: opts.output.decimals,
    amount: opts.amount.toString(),
    donationPercent,
    royaltiesBps,
    jupiterInAmount: plan.jupiterInAmount,
    expectedOut: plan.jupiterOutAmount,
    userOutAmount: plan.userOutAmount,
    royaltyAmount: plan.royaltyAmount,
    royaltyMint: plan.royaltyMint,
    royaltyWallet: plan.royaltyWallet,
    royaltySide: plan.royaltySide,
    platformFeeLamports: SWAP_PLATFORM_FEE_LAMPORTS,
    payKind,
    payLamports: payLamports.toString(),
    payTokenRaw,
    routeLabels: plan.routeLabels,
    exp: Date.now() + SWAP_QUOTE_TTL_MS,
  };

  return { ok: true, quote, token: signSwapQuote(quote), plan };
}
