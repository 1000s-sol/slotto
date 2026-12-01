import type { SwapToken } from "./config";
import { royaltyBaseUnits } from "./config";

/** Swap V2 meta-aggregator (Metis + JupiterZ + Dflow + OKX). */
const JUPITER_V2_BASES = [
  "https://api.jup.ag/swap/v2",
  "https://lite-api.jup.ag/swap/v2",
] as const;

/** Legacy Metis v1 — kept as a last-resort fallback. */
const JUPITER_METIS_V1_BASES = [
  "https://api.jup.ag/swap/v1",
  "https://lite-api.jup.ag/swap/v1",
] as const;

export type JupiterQuoteResponse = {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: Array<{
    swapInfo: {
      label?: string;
      ammKey?: string;
      inputMint: string;
      outputMint: string;
      inAmount: string;
      outAmount: string;
    };
    percent: number;
  }>;
};

/** How the executable swap should be assembled. */
export type SwapRouter = "metis" | "ultra";

export type SwapFeePlan = {
  /** Amount sent into Jupiter (after EMPIRE sell-side royalty). */
  jupiterInAmount: string;
  /** Expected Jupiter out before buy-side royalty. */
  jupiterOutAmount: string;
  /** EMPIRE (or project) royalty base units, if any. */
  royaltyAmount: string;
  royaltyMint: string | null;
  royaltyWallet: string | null;
  royaltySide: "input" | "output" | null;
  /** What the user keeps of the output after royalties. */
  userOutAmount: string;
  platformFeeLamports: number;
  royaltiesBps: number;
  routeLabels: string[];
  priceImpactPct: string;
  quote: JupiterQuoteResponse;
  /** Which Jupiter path produced this plan. */
  router: SwapRouter;
};

function jupiterHeaders(): HeadersInit {
  const key =
    process.env.JUPITER_API_KEY?.trim() ||
    process.env.JUPITER_ULTRA_API_KEY?.trim() ||
    "";
  return key ? { "x-api-key": key } : {};
}

function isUnroutable(status: number, body: string): boolean {
  if (status === 404 || status === 422) return true;
  const lower = body.toLowerCase();
  return (
    lower.includes("token_not_tradable") ||
    lower.includes("not tradable") ||
    lower.includes("no_routes_found") ||
    lower.includes("could_not_find_any_route") ||
    lower.includes("no routes") ||
    lower.includes("could not find")
  );
}

type V2OrderResponse = {
  inputMint?: string;
  outputMint?: string;
  inAmount?: string;
  outAmount?: string;
  otherAmountThreshold?: string;
  swapMode?: string;
  slippageBps?: number;
  priceImpactPct?: string | number;
  routePlan?: JupiterQuoteResponse["routePlan"];
  transaction?: string | null;
  requestId?: string;
  router?: string;
  error?: string;
  errorCode?: string | number;
  message?: string;
};

function orderToQuote(order: V2OrderResponse): JupiterQuoteResponse {
  const impact =
    order.priceImpactPct == null ? "0" : String(order.priceImpactPct);
  return {
    inputMint: order.inputMint ?? "",
    inAmount: order.inAmount!,
    outputMint: order.outputMint ?? "",
    outAmount: order.outAmount!,
    otherAmountThreshold: order.otherAmountThreshold ?? order.outAmount!,
    swapMode: order.swapMode ?? "ExactIn",
    slippageBps: order.slippageBps ?? 100,
    priceImpactPct: impact,
    routePlan: order.routePlan ?? [],
  };
}

/**
 * V2 `/order` without taker — quote only. Covers Metis + OKX + Dflow + JupiterZ.
 * Prefer this over Metis v1; thin / new pools often only route here.
 */
async function fetchV2Order(opts: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps?: number;
  taker?: string;
}): Promise<V2OrderResponse> {
  const params = new URLSearchParams({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount.toString(),
  });
  if (opts.taker) params.set("taker", opts.taker);
  if (opts.slippageBps != null) {
    params.set("slippageBps", String(opts.slippageBps));
  }

  let lastError = "Jupiter quote unavailable";
  for (const base of JUPITER_V2_BASES) {
    try {
      const res = await fetch(`${base}/order?${params}`, {
        cache: "no-store",
        headers: jupiterHeaders(),
      });
      const text = await res.text().catch(() => "");
      let json: V2OrderResponse = {};
      try {
        json = JSON.parse(text) as V2OrderResponse;
      } catch {
        /* keep empty */
      }
      if (!res.ok) {
        lastError = `Jupiter quote failed (${res.status}): ${text.slice(0, 180)}`;
        if (isUnroutable(res.status, text)) continue;
        continue;
      }
      if (json.error || json.errorCode) {
        lastError =
          json.error ||
          json.message ||
          String(json.errorCode) ||
          "Jupiter quote unavailable";
        continue;
      }
      if (!json.outAmount || !json.inAmount) {
        lastError = "Jupiter quote returned no amounts";
        continue;
      }
      return json;
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Jupiter quote request failed";
    }
  }
  throw new Error(lastError);
}

async function fetchMetisV1Quote(opts: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps?: number;
}): Promise<JupiterQuoteResponse> {
  const params = new URLSearchParams({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount.toString(),
    slippageBps: String(opts.slippageBps ?? 100),
    restrictIntermediateTokens: "false",
  });

  let lastError = "Jupiter Metis quote unavailable";
  for (const base of JUPITER_METIS_V1_BASES) {
    try {
      const res = await fetch(`${base}/quote?${params}`, {
        cache: "no-store",
        headers: jupiterHeaders(),
      });
      const text = await res.text().catch(() => "");
      if (res.ok) return JSON.parse(text) as JupiterQuoteResponse;
      lastError = `Jupiter quote failed (${res.status}): ${text.slice(0, 180)}`;
      if (isUnroutable(res.status, text)) continue;
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Jupiter quote request failed";
    }
  }
  throw new Error(lastError);
}

export async function fetchJupiterQuote(opts: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps?: number;
}): Promise<{ quote: JupiterQuoteResponse; router: SwapRouter }> {
  if (opts.amount <= BigInt(0)) throw new Error("Amount must be positive");

  // 1) Swap V2 meta-aggregator — best coverage for thin / new pools.
  try {
    const order = await fetchV2Order(opts);
    // Metis routes can be rebuilt with /build (royalty injection). Aggregator-only
    // (okx/dflow/jupiterz) need the assembled /order transaction path.
    const engine = (order.router ?? "").toLowerCase();
    const router: SwapRouter =
      !engine || engine === "metis" ? "metis" : "ultra";
    return { quote: orderToQuote(order), router };
  } catch (v2Err) {
    // 2) Legacy Metis v1 as last resort.
    try {
      const quote = await fetchMetisV1Quote(opts);
      return { quote, router: "metis" };
    } catch {
      const msg =
        v2Err instanceof Error ? v2Err.message : "Jupiter quote unavailable";
      throw new Error(
        msg.includes("thin") || msg.includes("no route") || msg.includes("No Jupiter")
          ? msg
          : `No Jupiter route for this pair yet (thin liquidity). ${msg}`,
      );
    }
  }
}

/** Assembled swap tx from V2 /order (needed for OKX / Dflow / JupiterZ routes). */
export async function fetchUltraSwapOrder(opts: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  taker: string;
  slippageBps?: number;
}): Promise<{ quote: JupiterQuoteResponse; transactionBase64: string }> {
  const order = await fetchV2Order({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount,
    taker: opts.taker,
    slippageBps: opts.slippageBps,
  });
  if (!order.transaction) {
    throw new Error(
      "Jupiter did not return a swap transaction for this route — try again or pick a different pair",
    );
  }
  return {
    quote: orderToQuote(order),
    transactionBase64: order.transaction,
  };
}

function projectLeg(
  input: SwapToken,
  output: SwapToken,
): { token: SwapToken; side: "input" | "output" } | null {
  if (input.kind === "project") return { token: input, side: "input" };
  if (output.kind === "project") return { token: output, side: "output" };
  return null;
}

/**
 * Best Jupiter route, with a user-chosen donation on the project-token leg:
 * - Selling project token: donate % to founder wallet first, swap the rest
 * - Buying project token: swap full input, then donate % of received token
 */
export async function planSwapQuote(opts: {
  input: SwapToken;
  output: SwapToken;
  amount: bigint;
  platformFeeLamports: number;
  /** Donation on the project-token leg in bps (200/500/700/1000). */
  royaltiesBps: number;
  slippageBps?: number;
}): Promise<SwapFeePlan> {
  const leg =
    opts.royaltiesBps > 0 ? projectLeg(opts.input, opts.output) : null;
  let jupiterIn = opts.amount;
  let royaltyAmount = BigInt(0);
  let royaltySide: "input" | "output" | null = null;
  let royaltyMint: string | null = null;
  let royaltyWallet: string | null = null;

  if (leg?.side === "input") {
    royaltyAmount = royaltyBaseUnits(opts.amount, opts.royaltiesBps);
    jupiterIn = opts.amount - royaltyAmount;
    if (jupiterIn <= BigInt(0)) {
      throw new Error("Amount too small after project donation");
    }
    royaltySide = "input";
    royaltyMint = leg.token.mint;
    royaltyWallet = leg.token.royaltiesWallet?.trim() || null;
  }

  const { quote, router } = await fetchJupiterQuote({
    inputMint: opts.input.mint,
    outputMint: opts.output.mint,
    amount: jupiterIn,
    slippageBps: opts.slippageBps,
  });

  let userOut = BigInt(quote.outAmount);
  if (leg?.side === "output") {
    royaltyAmount = royaltyBaseUnits(userOut, opts.royaltiesBps);
    userOut = userOut - royaltyAmount;
    royaltySide = "output";
    royaltyMint = leg.token.mint;
    royaltyWallet = leg.token.royaltiesWallet?.trim() || null;
    if (userOut <= BigInt(0)) {
      throw new Error("Quote too small after project donation");
    }
  }

  const routeLabels = [
    ...new Set(
      (quote.routePlan ?? [])
        .map((r) => r.swapInfo.label?.trim())
        .filter((l): l is string => !!l),
    ),
  ];

  return {
    jupiterInAmount: jupiterIn.toString(),
    jupiterOutAmount: quote.outAmount,
    royaltyAmount: royaltyAmount.toString(),
    royaltyMint,
    royaltyWallet,
    royaltySide,
    userOutAmount: userOut.toString(),
    platformFeeLamports: opts.platformFeeLamports,
    royaltiesBps: opts.royaltiesBps,
    routeLabels,
    priceImpactPct: quote.priceImpactPct,
    quote,
    router,
  };
}

export type JupiterIxAccount = {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
};

export type JupiterInstruction = {
  programId: string;
  accounts: JupiterIxAccount[];
  data: string;
};

export type JupiterSwapInstructions = {
  tokenLedgerInstruction: JupiterInstruction | null;
  computeBudgetInstructions: JupiterInstruction[];
  setupInstructions: JupiterInstruction[];
  swapInstruction: JupiterInstruction;
  cleanupInstruction: JupiterInstruction | null;
  addressLookupTableAddresses: string[];
};

type V2BuildResponse = {
  computeBudgetInstructions?: JupiterInstruction[];
  setupInstructions?: JupiterInstruction[];
  swapInstruction?: JupiterInstruction;
  cleanupInstruction?: JupiterInstruction | null;
  otherInstructions?: JupiterInstruction[];
  addressesByLookupTableAddress?: Record<string, string[]> | null;
  error?: string;
  errorCode?: string | number;
  message?: string;
};

function buildResponseToInstructions(
  json: V2BuildResponse,
): JupiterSwapInstructions {
  if (!json.swapInstruction) {
    throw new Error("Jupiter /build returned no swap instruction");
  }
  const lutMap = json.addressesByLookupTableAddress ?? {};
  return {
    tokenLedgerInstruction: null,
    computeBudgetInstructions: json.computeBudgetInstructions ?? [],
    setupInstructions: [
      ...(json.setupInstructions ?? []),
      ...(json.otherInstructions ?? []),
    ],
    swapInstruction: json.swapInstruction,
    cleanupInstruction: json.cleanupInstruction ?? null,
    addressLookupTableAddresses: Object.keys(lutMap),
  };
}

async function fetchV2BuildInstructions(opts: {
  inputMint: string;
  outputMint: string;
  amount: string;
  userPublicKey: string;
  slippageBps?: number;
}): Promise<JupiterSwapInstructions> {
  const params = new URLSearchParams({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount,
    taker: opts.userPublicKey,
    slippageBps: String(opts.slippageBps ?? 100),
  });

  let lastError = "Jupiter /build unavailable";
  for (const base of JUPITER_V2_BASES) {
    try {
      const res = await fetch(`${base}/build?${params}`, {
        cache: "no-store",
        headers: jupiterHeaders(),
      });
      const text = await res.text().catch(() => "");
      let json: V2BuildResponse = {};
      try {
        json = JSON.parse(text) as V2BuildResponse;
      } catch {
        /* keep empty */
      }
      if (!res.ok) {
        lastError = `Jupiter /build failed (${res.status}): ${text.slice(0, 180)}`;
        continue;
      }
      if (json.error || json.errorCode) {
        lastError =
          json.error ||
          json.message ||
          String(json.errorCode) ||
          "Jupiter /build unavailable";
        continue;
      }
      return buildResponseToInstructions(json);
    } catch (e) {
      lastError = e instanceof Error ? e.message : "Jupiter /build failed";
    }
  }
  throw new Error(lastError);
}

async function fetchMetisV1SwapInstructions(opts: {
  quote: JupiterQuoteResponse;
  userPublicKey: string;
}): Promise<JupiterSwapInstructions> {
  let lastError = "Jupiter swap-instructions unavailable";
  for (const base of JUPITER_METIS_V1_BASES) {
    try {
      const res = await fetch(`${base}/swap-instructions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...jupiterHeaders(),
        },
        body: JSON.stringify({
          quoteResponse: opts.quote,
          userPublicKey: opts.userPublicKey,
          wrapAndUnwrapSol: true,
          dynamicComputeUnitLimit: true,
        }),
        cache: "no-store",
      });
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        lastError = `Jupiter swap-instructions failed (${res.status}): ${text.slice(0, 180)}`;
        continue;
      }
      return JSON.parse(text) as JupiterSwapInstructions;
    } catch (e) {
      lastError =
        e instanceof Error ? e.message : "Jupiter swap-instructions failed";
    }
  }
  throw new Error(lastError);
}

/**
 * Raw Metis instructions so we can inject royalty + platform-fee ixs.
 * Prefers Swap V2 `/build`. Metis v1 fallback always re-quotes Metis — never
 * reuse a V2/aggregator quoteResponse (that causes MARKET_NOT_FOUND).
 */
export async function fetchJupiterSwapInstructions(opts: {
  quote: JupiterQuoteResponse;
  userPublicKey: string;
  slippageBps?: number;
}): Promise<JupiterSwapInstructions> {
  const slippageBps = opts.slippageBps ?? opts.quote.slippageBps ?? 100;
  try {
    return await fetchV2BuildInstructions({
      inputMint: opts.quote.inputMint,
      outputMint: opts.quote.outputMint,
      amount: opts.quote.inAmount,
      userPublicKey: opts.userPublicKey,
      slippageBps,
    });
  } catch (buildErr) {
    console.warn(
      "[jupiter] /build failed, Metis v1 re-quote:",
      buildErr instanceof Error ? buildErr.message : buildErr,
    );
    const metisQuote = await fetchMetisV1Quote({
      inputMint: opts.quote.inputMint,
      outputMint: opts.quote.outputMint,
      amount: BigInt(opts.quote.inAmount),
      slippageBps,
    });
    return fetchMetisV1SwapInstructions({
      quote: metisQuote,
      userPublicKey: opts.userPublicKey,
    });
  }
}

/**
 * Vault settle path: prefer assembled V2 `/order` (taker=vault), then `/build`,
 * then Metis v1. Never builds Metis instructions from a V2 route plan.
 */
export async function fetchVaultSwapExecutable(opts: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  taker: string;
  slippageBps?: number;
}): Promise<
  | { kind: "transaction"; transactionBase64: string }
  | { kind: "instructions"; instructions: JupiterSwapInstructions }
> {
  const slippageBps = opts.slippageBps ?? 100;
  try {
    const ultra = await fetchUltraSwapOrder({
      inputMint: opts.inputMint,
      outputMint: opts.outputMint,
      amount: opts.amount,
      taker: opts.taker,
      slippageBps,
    });
    return { kind: "transaction", transactionBase64: ultra.transactionBase64 };
  } catch (ultraErr) {
    console.warn(
      "[jupiter] vault /order failed:",
      ultraErr instanceof Error ? ultraErr.message : ultraErr,
    );
  }

  try {
    const instructions = await fetchV2BuildInstructions({
      inputMint: opts.inputMint,
      outputMint: opts.outputMint,
      amount: opts.amount.toString(),
      userPublicKey: opts.taker,
      slippageBps,
    });
    return { kind: "instructions", instructions };
  } catch (buildErr) {
    console.warn(
      "[jupiter] vault /build failed:",
      buildErr instanceof Error ? buildErr.message : buildErr,
    );
  }

  const metisQuote = await fetchMetisV1Quote({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount,
    slippageBps,
  });
  const instructions = await fetchMetisV1SwapInstructions({
    quote: metisQuote,
    userPublicKey: opts.taker,
  });
  return { kind: "instructions", instructions };
}
