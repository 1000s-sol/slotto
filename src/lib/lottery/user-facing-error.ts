import { BuyPreflightError } from "./preflight-buy-sol";
import { isRpcAuthError } from "./rpc-url";

type BuyErrorContext = {
  /** "SOL" or SPL mint address */
  payWith?: "SOL" | string;
  /** Display symbol for SPL (e.g. DEADS, EMPIRE). */
  tokenLabel?: string;
};

function errorStrings(error: unknown): string[] {
  const out: string[] = [];
  if (error == null) return out;

  if (typeof error === "string") {
    out.push(error);
    return out;
  }

  if (error instanceof Error) {
    out.push(error.message);
    const nested = (error as Error & { cause?: unknown }).cause;
    if (nested) out.push(...errorStrings(nested));
    return out;
  }

  if (typeof error === "object") {
    const o = error as Record<string, unknown>;
    if (typeof o.message === "string") out.push(o.message);
    if (typeof o.msg === "string") out.push(o.msg);
    if (o.code === 429 || o.status === 429 || o.statusCode === 429) {
      out.push("429 Too Many Requests");
    }
    const headers = o.headers;
    if (headers && typeof headers === "object") {
      const h = headers as Record<string, unknown>;
      const retryAfter =
        h["retry-after"] ?? h["Retry-After"] ?? h.retryAfter;
      if (retryAfter != null) {
        out.push(`retry-after ${String(retryAfter)}`);
      }
    }
    if (Array.isArray(o.logs)) {
      for (const line of o.logs) {
        if (typeof line === "string") out.push(line);
      }
    }
    const inner = o.error;
    if (inner && typeof inner === "object") {
      const ie = inner as Record<string, unknown>;
      if (typeof ie.message === "string") out.push(ie.message);
      if (typeof ie.errorMessage === "string") out.push(ie.errorMessage);
    }
  }

  return out;
}

function combinedErrorText(error: unknown): string {
  return errorStrings(error).join("\n");
}

/** Full RPC / on-chain error text (nested logs, causes). Used for retry detection. */
export function lotteryRpcErrorText(error: unknown): string {
  return combinedErrorText(error);
}

function parseRetrySeconds(text: string): number | null {
  const patterns = [
    /try again in (\d+)\s*seconds?/i,
    /retry[- ]after[:\s]+(\d+)/i,
    /retry after (\d+)/i,
    /wait (\d+)\s*seconds?/i,
    /(\d+)\s*seconds?\s*(?:until|before)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

/** When RPC does not say how long to wait, use a conservative default. */
const RATE_LIMIT_DEFAULT_WAIT_SECONDS = 30;

function isRateLimited(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b429\b/.test(lower) ||
    lower.includes("too many requests") ||
    lower.includes("rate limit") ||
    lower.includes("rate limited")
  );
}

function isWalletRejected(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("user rejected") ||
    lower.includes("user denied") ||
    lower.includes("rejected the request") ||
    lower.includes("transaction cancelled") ||
    lower.includes("transaction canceled")
  );
}

function isWalletClusterMismatch(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("attempt to debit an account but found no record") ||
    lower.includes("account not found") ||
    lower.includes("could not find account") ||
    (lower.includes("simulation failed") &&
      (lower.includes("accountnotfound") ||
        lower.includes("account not found") ||
        lower.includes("incorrect program id")))
  );
}

function isInsufficientSol(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    lower.includes("insufficientfundsforrent") ||
    lower.includes("insufficient funds for rent")
  ) {
    return false;
  }
  if (
    /\binsufficient\s+sol\b/i.test(lower) ||
    lower.includes("not enough sol") ||
    lower.includes("needs a little sol")
  ) {
    return true;
  }
  return (
    lower.includes("insufficient lamports") ||
    lower.includes("insufficient funds for fee") ||
    lower.includes("insufficientfundsforfee") ||
    (lower.includes("insufficient funds") &&
      !lower.includes("buyer_token") &&
      !lower.includes("token")) ||
    (lower.includes("simulation failed") &&
      lower.includes("transfer") &&
      lower.includes("lamports"))
  );
}

function isInsufficientSplToken(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    /\byou need\b.+\bbut this wallet holds\b/i.test(lower) ||
    (lower.includes("add ") && lower.includes(" to your wallet"))
  ) {
    return !isInsufficientSol(text);
  }
  if (
    lower.includes("accountnotinitialized") &&
    (lower.includes("buyer_token") || lower.includes("buyer token"))
  ) {
    return true;
  }
  if (lower.includes("buyer_token") && lower.includes("3012")) {
    return true;
  }
  if (
    lower.includes("error number: 3012") &&
    lower.includes("accountnotinitialized")
  ) {
    return true;
  }
  if (
    lower.includes("insufficient funds") &&
    (lower.includes("token") || lower.includes("buyer_token"))
  ) {
    return true;
  }
  if (
    lower.includes("error code: insufficientfunds") ||
    lower.includes("insufficientfunds")
  ) {
    return true;
  }
  if (
    lower.includes("custom program error") &&
    (lower.includes("0x1") || lower.includes(" insufficient"))
  ) {
    // SPL Token error 1 = InsufficientFunds
    return true;
  }
  if (
    /\byou need\b.+\bticket/i.test(lower) &&
    /\bholds\b/i.test(lower)
  ) {
    return true;
  }
  return false;
}

function looksLikeRpcJargon(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("program log") ||
    lower.includes("program error") ||
    lower.includes("error code") ||
    lower.includes("error number") ||
    lower.includes("instruction error") ||
    lower.includes("simulation failed") ||
    lower.includes("failed to send") ||
    lower.includes("blockhash") ||
    lower.includes("0x") ||
    lower.includes("custom program") ||
    lower.includes("would fail on-chain") ||
    lower.includes("rpc") ||
    lower.includes("helius") ||
    /"instruction"\s*:/i.test(text) ||
    text.length > 160
  );
}

function splTokenLabel(context: BuyErrorContext): string {
  const raw = context.tokenLabel?.trim();
  if (raw) return raw;
  return "token";
}

const RETRY_GENERIC = "Unable to complete. Please try again.";

/** Map raw wallet / RPC / Anchor errors to short copy for the buy-tickets UI. */
export function formatLotteryBuyError(
  error: unknown,
  context: BuyErrorContext = {},
): string {
  const text = combinedErrorText(error);
  if (!text.trim()) return RETRY_GENERIC;

  if (isWalletRejected(text)) {
    return "Transaction cancelled in your wallet.";
  }

  if (
    text.toLowerCase().includes("no signers") ||
    text.toLowerCase().includes("no signer")
  ) {
    return "Wallet signing failed. Hard refresh, reconnect Phantom on mainnet, then try again.";
  }

  if (isRateLimited(text)) {
    const seconds =
      parseRetrySeconds(text) ?? RATE_LIMIT_DEFAULT_WAIT_SECONDS;
    return `Rate limit reached. Please wait ${seconds} second${seconds === 1 ? "" : "s"} and try again.`;
  }

  if (isRpcAuthError(text)) {
    return RETRY_GENERIC;
  }

  const payingSpl = Boolean(context.payWith && context.payWith !== "SOL");
  const token = splTokenLabel(context);

  if (isWalletClusterMismatch(text)) {
    return "Switch Phantom to Mainnet Beta, then try again.";
  }

  if (
    text.toLowerCase().includes("team_token") ||
    text.toLowerCase().includes("team token")
  ) {
    return `${token} ticket sales are not ready yet. Please try again shortly.`;
  }

  if (payingSpl && isInsufficientSplToken(text)) {
    return `Insufficient ${token}.`;
  }

  if (isInsufficientSol(text)) {
    return "Insufficient SOL.";
  }

  if (!payingSpl && isInsufficientSplToken(text)) {
    return "Insufficient SOL.";
  }

  if (
    text.includes("OutsideSalesWindow") ||
    text.toLowerCase().includes("outside sales window")
  ) {
    return "Ticket sales are not open right now. Check the countdown on this page.";
  }

  if (
    text.includes("SplQuotedPriceTooLow") ||
    text.includes("SplQuotedPriceTooHigh") ||
    text.toLowerCase().includes("price is below the minimum band") ||
    text.toLowerCase().includes("price exceeds on-chain max")
  ) {
    return "Token price moved — refresh the page and try again.";
  }

  if (
    text.includes("TicketChunkNotInitialized") ||
    text.includes("ticket chunk not initialized")
  ) {
    return "Ticket sales are not ready yet for this draw. Please try again shortly.";
  }

  if (
    text.includes("Transaction not confirmed") ||
    text.toLowerCase().includes("confirmation timed out")
  ) {
    return (
      "Transaction sent but not confirmed yet. Refresh the page — " +
      "if your tickets increased it succeeded. Otherwise wait a minute and try again."
    );
  }

  // Keep short, already-friendly preflight lines; never leak RPC jargon.
  if (
    error instanceof BuyPreflightError &&
    !looksLikeRpcJargon(text) &&
    text.length <= 160
  ) {
    return text;
  }

  if (looksLikeRpcJargon(text) || text.length > 120) {
    return RETRY_GENERIC;
  }

  return text;
}

/** Load failures on /buyback — never show raw RPC to visitors. */
export function formatBuybackLoadError(error: unknown): string {
  const text = combinedErrorText(error);
  if (isRateLimited(text)) {
    const seconds =
      parseRetrySeconds(text) ?? RATE_LIMIT_DEFAULT_WAIT_SECONDS;
    return `Temporarily unavailable. Please wait ${seconds}s and try again.`;
  }
  return "Unable to load buyback data. Please try again.";
}

/** Admin on-chain actions (create draw, init, team ATA). */
export function formatLotteryAdminError(error: unknown): string {
  const text = combinedErrorText(error);
  if (
    text.includes("Server Components render") ||
    text.includes("digest property") ||
    /\bdigest\b/i.test(text)
  ) {
    return (
      "Admin server call failed (production hid the detail). Hard-refresh, reconnect Phantom on Mainnet, " +
      "create SOL-only (no SPL tokens), and retry. If it still fails, check Vercel function logs for this request."
    );
  }
  if (
    text.includes("403") ||
    text.toLowerCase().includes("access forbidden")
  ) {
    return (
      "RPC 403 — server could not reach Solana. On Vercel: remove LOTTERY_RPC_URL if it is a Helius URL " +
      "(use HELIUS_API_KEY instead), confirm HELIUS_API_KEY is valid, redeploy, hard-refresh, and retry."
    );
  }
  if (
    text.includes("ConstraintSeeds") ||
    text.includes("seeds constraint was violated") ||
    text.includes("Error Number: 2006")
  ) {
    return (
      "Draw account mismatch: the app used the wrong draw id for this cluster. " +
      "Hard-refresh the page, confirm “Next draw id” matches mainnet (should be 1 after draw #0 refunded), then create again."
    );
  }
  if (text.length > 200) {
    return `${text.slice(0, 200)}…`;
  }
  return text.trim() || "On-chain action failed.";
}

/** Crank / auto-settle errors shown on the homepage. */
export function formatLotterySettlementError(error: unknown): string {
  const text = combinedErrorText(error);
  if (
    text.includes("Server Components render") ||
    text.includes("digest property") ||
    /\bdigest\b/i.test(text)
  ) {
    return "Settlement timed out in the browser. Refresh — the draw may already be settled.";
  }
  if (text.includes("Unknown action")) {
    return "Settlement already completed or duplicate crank — refresh the page.";
  }
  if (
    text.includes("Public crank disabled") ||
    text.includes("server cron")
  ) {
    return "Draw settlement runs automatically every few minutes. Refresh the page shortly.";
  }
  if (
    text.includes("Keeper not configured") ||
    text.includes("LOTTERY_KEEPER_SECRET_KEY")
  ) {
    return "Auto-settlement is not configured on Vercel (set LOTTERY_KEEPER_SECRET_KEY). An admin can run: npm run lottery:settle -- <drawId>";
  }
  if (
    /no eligible randomness oracle/i.test(text) ||
    /no randomness oracle candidates/i.test(text)
  ) {
    return "Switchboard has no live randomness oracles (network wind-down). Deploy the force_settle program upgrade, then click Settle again.";
  }
  if (
    /force_settle|force settle|invalid instruction/i.test(text) &&
    /program|instruction|idl/i.test(text)
  ) {
    return "force_settle is not on-chain yet — run lottery:deploy:mainnet with the upgrade, then Settle again.";
  }
  if (
    /Keeper underfunded for Switchboard RandomnessInit/i.test(text)
  ) {
    return "Keeper wallet is underfunded for Switchboard, and force_settle did not finish. Fund the keeper, deploy the stable force_settle upgrade, then Settle again.";
  }
  if (
    /WinnerMismatch/i.test(text) ||
    /RequireKeysEqViolated/i.test(text) ||
    text.includes("0x179a") ||
    text.includes("0x9c6")
  ) {
    return "force_settle named the wrong winner accounts (clock hash raced the chain). Deploy the stable force_settle program upgrade and matching app, then Settle again.";
  }
  if (
    /invalidquote/i.test(text) ||
    text.includes("0x1771") ||
    text.includes("6001")
  ) {
    return "Switchboard VRF commit failed (InvalidQuote). Click Settle again — if oracles stay down, deploy force_settle and retry.";
  }
  if (
    text.includes("block height exceeded") ||
    text.includes("has expired") ||
    text.includes("not confirmed in time")
  ) {
    return "Solana RPC was too slow and the tx expired. Click Settle again.";
  }
  if (/is not vrfrequested/i.test(text)) {
    return "VRF was reset mid-settle — click Settle again to re-request, then wait a few seconds for settle.";
  }
  if (
    text.includes("invalid api key") ||
    text.includes("-32401") ||
    text.includes("401 Unauthorized")
  ) {
    return "Vercel RPC misconfigured: fix or remove HELIUS_API_KEY, set LOTTERY_CLUSTER=devnet, or set LOTTERY_RPC_URL to https://api.devnet.solana.com.";
  }
  if (isRateLimited(text)) {
    const seconds =
      parseRetrySeconds(text) ?? RATE_LIMIT_DEFAULT_WAIT_SECONDS;
    return `RPC rate limit — wait ${seconds}s and refresh.`;
  }
  if (text.length > 200) {
    return `${text.slice(0, 200)}…`;
  }
  return text.trim() || "Settlement failed. Try again or run lottery:settle locally.";
}
