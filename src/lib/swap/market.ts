import { SWAP_EMPIRE_MINT, swapTokenByMint } from "./config";

export type SwapMarketSnapshot = {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  volume24hUsd: number | null;
  liquidityUsd: number | null;
  pairAddress: string | null;
  dexId: string | null;
  chartEmbedUrl: string | null;
  dexUrl: string | null;
  imageUrl: string | null;
};

type DexPair = {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  url?: string;
  priceUsd?: string;
  priceChange?: { h24?: number };
  volume?: { h24?: number };
  liquidity?: { usd?: number };
  baseToken?: { address?: string; symbol?: string; name?: string };
  info?: { imageUrl?: string };
};

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Best Solana pair for a project mint (highest liquidity). */
export async function fetchSwapMarket(
  mint: string,
): Promise<SwapMarketSnapshot> {
  const listed = swapTokenByMint(mint);
  const fallback: SwapMarketSnapshot = {
    mint,
    symbol: listed?.symbol ?? mint.slice(0, 4),
    name: listed?.name ?? listed?.symbol ?? "Token",
    priceUsd: null,
    priceChange24hPct: null,
    volume24hUsd: null,
    liquidityUsd: null,
    pairAddress: null,
    dexId: null,
    chartEmbedUrl: null,
    dexUrl: null,
    imageUrl: null,
  };

  try {
    const res = await fetch(
      `https://api.dexscreener.com/tokens/v1/solana/${mint}`,
      { headers: { Accept: "application/json" }, next: { revalidate: 60 } },
    );
    if (!res.ok) return fallback;
    const rows = (await res.json()) as DexPair[];
    if (!Array.isArray(rows) || rows.length === 0) return fallback;

    const sorted = [...rows].sort(
      (a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0),
    );
    const pair =
      sorted.find((p) => p.baseToken?.address === mint) ?? sorted[0];
    if (!pair?.pairAddress) return fallback;

    const chartEmbedUrl = `https://dexscreener.com/solana/${pair.pairAddress}?embed=1&theme=dark&trades=0&info=0`;

    return {
      mint,
      symbol:
        listed?.symbol ??
        pair.baseToken?.symbol ??
        fallback.symbol,
      name:
        listed?.name ??
        pair.baseToken?.name ??
        fallback.name,
      priceUsd: num(pair.priceUsd),
      priceChange24hPct: num(pair.priceChange?.h24),
      volume24hUsd: num(pair.volume?.h24),
      liquidityUsd: num(pair.liquidity?.usd),
      pairAddress: pair.pairAddress,
      dexId: pair.dexId ?? null,
      chartEmbedUrl,
      dexUrl: pair.url ?? `https://dexscreener.com/solana/${pair.pairAddress}`,
      imageUrl: pair.info?.imageUrl?.trim() || null,
    };
  } catch {
    return fallback;
  }
}

export function defaultSwapProjectMint(): string {
  return SWAP_EMPIRE_MINT;
}
