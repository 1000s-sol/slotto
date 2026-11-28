import { LAMPORTS_SOL_TICKET_SETUP_FEE } from "@/lib/lottery/constants";
import { LOTTERY_SETUP_VAULT } from "@/lib/lottery/recipients";
import { WRAPPED_SOL_MINT } from "@/lib/token-usd-prices";

/** Same platform fee as a ticket sale setup fee (0.0005 SOL). */
export const SWAP_PLATFORM_FEE_LAMPORTS = LAMPORTS_SOL_TICKET_SETUP_FEE;
export const SWAP_PLATFORM_FEE_WALLET = LOTTERY_SETUP_VAULT;

export const SWAP_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SWAP_EMPIRE_MINT = "EmpirdtfUMfBQXEjnNmTngeimjfizfuSBD3TN9zqzydj";

export type SwapTokenKind = "base" | "project";

export type SwapToken = {
  id: string;
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  kind: SwapTokenKind;
  /** Project-token creator royalties in bps (300 = 3%). */
  royaltiesBps?: number;
  /** Receives royalties when this project token is in the swap. */
  royaltiesWallet?: string;
};

const empireRoyaltiesWallet =
  process.env.NEXT_PUBLIC_SWAP_EMPIRE_ROYALTIES_WALLET?.trim() || "";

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
 * Project tokens currently enabled for Slotto Swap (EMPIRE test).
 * Add more rows later; UI only offers SOL / USDC / listed project tokens.
 */
export const SWAP_PROJECT_TOKENS: SwapToken[] = [
  {
    id: "empire",
    symbol: "EMPIRE",
    name: "Omerta Empire City",
    mint: SWAP_EMPIRE_MINT,
    decimals: 5,
    kind: "project",
    royaltiesBps: 300,
    royaltiesWallet: empireRoyaltiesWallet,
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

/** 3% of EMPIRE (or other project token) amount in base units. */
export function royaltyBaseUnits(amount: bigint, royaltiesBps: number): bigint {
  if (amount <= BigInt(0) || royaltiesBps <= 0) return BigInt(0);
  return (amount * BigInt(royaltiesBps)) / BigInt(10_000);
}
