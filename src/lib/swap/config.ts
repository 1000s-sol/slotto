import { LAMPORTS_SOL_TICKET_SETUP_FEE } from "@/lib/lottery/constants";
import { LOTTERY_SETUP_VAULT } from "@/lib/lottery/recipients";
import { WRAPPED_SOL_MINT } from "@/lib/token-usd-prices";

/** Same platform fee as a ticket sale setup fee (0.0005 SOL). */
export const SWAP_PLATFORM_FEE_LAMPORTS = LAMPORTS_SOL_TICKET_SETUP_FEE;
export const SWAP_PLATFORM_FEE_WALLET = LOTTERY_SETUP_VAULT;

export const SWAP_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SWAP_EMPIRE_MINT = "EmpirdtfUMfBQXEjnNmTngeimjfizfuSBD3TN9zqzydj";

/** User-chosen project donation rates (percent of the project-token leg). */
export const SWAP_DONATION_PERCENTS = [2, 5, 7, 10] as const;
export type SwapDonationPercent = (typeof SWAP_DONATION_PERCENTS)[number];
export const SWAP_DONATION_DEFAULT_PERCENT: SwapDonationPercent = 5;

export function donationPercentToBps(percent: number): number {
  return Math.round(percent * 100);
}

export function parseDonationPercent(raw: unknown): SwapDonationPercent {
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string"
        ? Number(raw)
        : NaN;
  if ((SWAP_DONATION_PERCENTS as readonly number[]).includes(n)) {
    return n as SwapDonationPercent;
  }
  return SWAP_DONATION_DEFAULT_PERCENT;
}

export type SwapTokenKind = "base" | "project";

export type SwapToken = {
  id: string;
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  kind: SwapTokenKind;
  /** Receives user donation when this project token is in the swap. */
  royaltiesWallet?: string;
};

export function royaltiesWalletEnv(symbol: string): string {
  const key = `NEXT_PUBLIC_SWAP_${symbol.toUpperCase()}_ROYALTIES_WALLET`;
  return process.env[key]?.trim() || "";
}

/** Always-available quote legs while any Slotto project token is listed. */
export const SWAP_BASE_TOKENS: SwapToken[] = [
  {
    id: "sol",
    symbol: "SOL",
    name: "Solana",
    mint: WRAPPED_SOL_MINT,
    decimals: 9,
    kind: "base",
  },
  {
    id: "usdc",
    symbol: "USDC",
    name: "USD Coin",
    mint: SWAP_USDC_MINT,
    decimals: 6,
    kind: "base",
  },
];

/**
 * Liquid project tokens enabled on the current Slotto draw (draw #9 mode=1).
 * Chart / donation focus dropdown uses this list.
 */
export const SWAP_PROJECT_TOKENS: SwapToken[] = [
  {
    id: "empire",
    symbol: "EMPIRE",
    name: "Omerta Empire City",
    mint: SWAP_EMPIRE_MINT,
    decimals: 5,
    kind: "project",
    royaltiesWallet: royaltiesWalletEnv("EMPIRE"),
  },
  {
    id: "blunana",
    symbol: "BLUNANA",
    name: "Blunana Coin",
    mint: "C9vfeaCLhJy7sykgKnfzi6RikawQNoGtRKwsaupKavmV",
    decimals: 6,
    kind: "project",
    royaltiesWallet: royaltiesWalletEnv("BLUNANA"),
  },
  {
    id: "deads",
    symbol: "DEADS",
    name: "Solana Deads",
    mint: "DEADsWJZaonaiZPFkrqEEBGf43mzA5uHeHpwgy9dW666",
    decimals: 9,
    kind: "project",
    royaltiesWallet: royaltiesWalletEnv("DEADS"),
  },
  {
    id: "ldz",
    symbol: "LDZ",
    name: "Voodoo",
    mint: "E5ZVeBMazQAYq4UEiSNRLxfMeRds9SKL31yPan7j5GJK",
    decimals: 9,
    kind: "project",
    royaltiesWallet: royaltiesWalletEnv("LDZ"),
  },
  {
    id: "ryc",
    symbol: "RYC",
    name: "The Rejects",
    mint: "FPTaXcvgE4Jwf5NK4tLcZAqPqHooPgFxZ8yWbEaTZ6W5",
    decimals: 9,
    kind: "project",
    royaltiesWallet: royaltiesWalletEnv("RYC"),
  },
  {
    id: "serumx",
    symbol: "SERUMX",
    name: "Serumx",
    mint: "64vQ6Km98vEZnz7a1MmgMjsaDYUL7RaLJCDmRiggBAGS",
    decimals: 9,
    kind: "project",
    royaltiesWallet: royaltiesWalletEnv("SERUMX"),
  },
];

export function swapListedTokens(): SwapToken[] {
  return [...SWAP_BASE_TOKENS, ...SWAP_PROJECT_TOKENS];
}

export function swapTokenByMint(mint: string): SwapToken | undefined {
  return swapListedTokens().find((t) => t.mint === mint);
}

export function swapTokenById(id: string): SwapToken | undefined {
  return swapListedTokens().find((t) => t.id === id);
}

/** Donation share of the project-token leg in base units. */
export function royaltyBaseUnits(amount: bigint, royaltiesBps: number): bigint {
  if (amount <= BigInt(0) || royaltiesBps <= 0) return BigInt(0);
  return (amount * BigInt(royaltiesBps)) / BigInt(10_000);
}
