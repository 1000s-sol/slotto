import type { SwapToken } from "./config";
import { royaltyBaseUnits } from "./config";

const JUPITER_SWAP_API = "https://api.jup.ag/swap/v1";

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
  routeLabels: string[];
  priceImpactPct: string;
  quote: JupiterQuoteResponse;
};

export async function fetchJupiterQuote(opts: {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps?: number;
}): Promise<JupiterQuoteResponse> {
  if (opts.amount <= BigInt(0)) throw new Error("Amount must be positive");
  const params = new URLSearchParams({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount.toString(),
    slippageBps: String(opts.slippageBps ?? 100),
  });
  const res = await fetch(`${JUPITER_SWAP_API}/quote?${params}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Jupiter quote failed (${res.status}): ${text.slice(0, 180)}`);
  }
  return (await res.json()) as JupiterQuoteResponse;
}

function projectLeg(
  input: SwapToken,
  output: SwapToken,
): { token: SwapToken; side: "input" | "output" } | null {
  if (input.kind === "project" && (input.royaltiesBps ?? 0) > 0) {
    return { token: input, side: "input" };
  }
  if (output.kind === "project" && (output.royaltiesBps ?? 0) > 0) {
    return { token: output, side: "output" };
  }
  return null;
}

/**
 * Best Jupiter route, with project-token royalties applied to the EMPIRE leg:
 * - Selling project token: 3% to royalties wallet first, swap the rest
 * - Buying project token: swap full input, then 3% of received token to royalties
 */
export async function planSwapQuote(opts: {
  input: SwapToken;
  output: SwapToken;
  amount: bigint;
  platformFeeLamports: number;
  slippageBps?: number;
}): Promise<SwapFeePlan> {
  const leg = projectLeg(opts.input, opts.output);
  let jupiterIn = opts.amount;
  let royaltyAmount = BigInt(0);
  let royaltySide: "input" | "output" | null = null;
  let royaltyMint: string | null = null;
  let royaltyWallet: string | null = null;

  if (leg?.side === "input") {
    const bps = leg.token.royaltiesBps ?? 0;
    royaltyAmount = royaltyBaseUnits(opts.amount, bps);
    jupiterIn = opts.amount - royaltyAmount;
    if (jupiterIn <= BigInt(0)) throw new Error("Amount too small after royalties");
    royaltySide = "input";
    royaltyMint = leg.token.mint;
    royaltyWallet = leg.token.royaltiesWallet?.trim() || null;
  }

  const quote = await fetchJupiterQuote({
    inputMint: opts.input.mint,
    outputMint: opts.output.mint,
    amount: jupiterIn,
    slippageBps: opts.slippageBps,
  });

  let userOut = BigInt(quote.outAmount);
  if (leg?.side === "output") {
    const bps = leg.token.royaltiesBps ?? 0;
    royaltyAmount = royaltyBaseUnits(userOut, bps);
    userOut = userOut - royaltyAmount;
    royaltySide = "output";
    royaltyMint = leg.token.mint;
    royaltyWallet = leg.token.royaltiesWallet?.trim() || null;
    if (userOut <= BigInt(0)) throw new Error("Quote too small after royalties");
  }

  const routeLabels = [
    ...new Set(
      quote.routePlan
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
    routeLabels,
    priceImpactPct: quote.priceImpactPct,
    quote,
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

export async function fetchJupiterSwapInstructions(opts: {
  quote: JupiterQuoteResponse;
  userPublicKey: string;
}): Promise<JupiterSwapInstructions> {
  const res = await fetch(`${JUPITER_SWAP_API}/swap-instructions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quoteResponse: opts.quote,
      userPublicKey: opts.userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Jupiter swap-instructions failed (${res.status}): ${text.slice(0, 180)}`,
    );
  }
  return (await res.json()) as JupiterSwapInstructions;
}
