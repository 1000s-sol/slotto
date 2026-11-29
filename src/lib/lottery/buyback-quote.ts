import { createHmac, timingSafeEqual } from "node:crypto";

import { BUYBACK_RATE } from "./buyback-rate";
import { fetchBuybackSnapshot, type BuybackTokenRow } from "./buyback-data";

export const BUYBACK_QUOTE_TTL_MS = 120_000;
/** After SOL is sent, honor the locked quote a bit longer for confirm retries. */
export const BUYBACK_QUOTE_CONFIRM_GRACE_MS = 30 * 60_000;

export type BuybackQuotePayload = {
  mint: string;
  buyer: string;
  percent: number;
  tokenAmountRaw: string;
  decimals: number;
  symbol: string;
  lamports: string;
  tokenUsd: number;
  solUsd: number;
  buybackSol: number;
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

export function signBuybackQuote(payload: BuybackQuotePayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${hmac(body)}`;
}

export function parseBuybackQuote(
  token: string | undefined,
  opts?: { allowExpiredGrace?: boolean },
): BuybackQuotePayload | null {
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
    ) as BuybackQuotePayload;
    if (!json.mint || !json.buyer || !json.tokenAmountRaw || !json.lamports) {
      return null;
    }
    if (!Number.isFinite(json.exp)) return null;
    const deadline = opts?.allowExpiredGrace
      ? json.exp + BUYBACK_QUOTE_CONFIRM_GRACE_MS
      : json.exp;
    if (Date.now() > deadline) return null;
    return json;
  } catch {
    return null;
  }
}

export function clampBuybackPercent(raw: unknown): number {
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw)
        : NaN;
  if (!Number.isFinite(n)) return 100;
  return Math.min(100, Math.max(1, Math.round(n)));
}

function uiFromRaw(raw: bigint, decimals: number): number {
  if (decimals <= 0) return Number(raw);
  const base = BigInt(10) ** BigInt(decimals);
  const whole = raw / base;
  const frac = raw % base;
  return Number(whole) + Number(frac) / Number(base);
}

export function computeBuybackAmounts(opts: {
  row: BuybackTokenRow;
  percent: number;
}): {
  tokenAmountRaw: bigint;
  lamports: bigint;
  buybackSol: number;
  tokenUsd: number;
  solUsd: number;
} | { error: string } {
  const percent = clampBuybackPercent(opts.percent);
  let held: bigint;
  try {
    held = BigInt(opts.row.tokensHeldRaw || "0");
  } catch {
    return { error: "Invalid vault balance" };
  }
  if (held <= BigInt(0)) return { error: "No tokens available for buyback" };
  if (opts.row.tokenUsd == null || !Number.isFinite(opts.row.tokenUsd)) {
    return { error: "Token price unavailable" };
  }
  if (opts.row.solUsd == null || !(opts.row.solUsd > 0)) {
    return { error: "SOL price unavailable" };
  }

  const tokenAmountRaw = (held * BigInt(percent)) / BigInt(100);
  if (tokenAmountRaw <= BigInt(0)) {
    return { error: "Amount too small" };
  }

  const ui = uiFromRaw(tokenAmountRaw, opts.row.decimals);
  const buybackUsd = ui * opts.row.tokenUsd * BUYBACK_RATE;
  const buybackSol = buybackUsd / opts.row.solUsd;
  if (!Number.isFinite(buybackSol) || buybackSol <= 0) {
    return { error: "Unable to price buyback" };
  }

  // Round up to whole lamports so founders never underpay the locked quote.
  const lamports = BigInt(Math.ceil(buybackSol * 1e9));
  if (lamports < BigInt(5_000)) {
    return { error: "Buyback amount too small" };
  }

  return {
    tokenAmountRaw,
    lamports,
    buybackSol,
    tokenUsd: opts.row.tokenUsd,
    solUsd: opts.row.solUsd,
  };
}

export async function buildFounderBuybackQuote(opts: {
  mint: string;
  buyer: string;
  percent: number;
}): Promise<
  | { ok: true; quote: BuybackQuotePayload; token: string; row: BuybackTokenRow }
  | { ok: false; error: string }
> {
  const mint = opts.mint.trim();
  const buyer = opts.buyer.trim();
  const percent = clampBuybackPercent(opts.percent);
  if (!mint || !buyer) return { ok: false, error: "mint and buyer required" };

  const snapshot = await fetchBuybackSnapshot();
  const row = snapshot.tokens.find((t) => t.mint === mint);
  if (!row) return { ok: false, error: "Token not available for buyback" };

  const amounts = computeBuybackAmounts({ row, percent });
  if ("error" in amounts) return { ok: false, error: amounts.error };

  const quote: BuybackQuotePayload = {
    mint,
    buyer,
    percent,
    tokenAmountRaw: amounts.tokenAmountRaw.toString(),
    decimals: row.decimals,
    symbol: row.symbol,
    lamports: amounts.lamports.toString(),
    tokenUsd: amounts.tokenUsd,
    solUsd: amounts.solUsd,
    buybackSol: amounts.buybackSol,
    exp: Date.now() + BUYBACK_QUOTE_TTL_MS,
  };

  return { ok: true, quote, token: signBuybackQuote(quote), row };
}
