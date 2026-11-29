/** Major Solana venues Jupiter routes across — shown on /swap. */
export type SwapDexLogo = {
  id: string;
  name: string;
  src: string;
};

/** Bump when replacing files so mobile/tablet caches pick up new assets. */
const DEX_LOGO_V = "20261129b";

function dexLogo(file: string): string {
  return `/dex-logos/${file}?v=${DEX_LOGO_V}`;
}

export const SWAP_DEX_LOGOS: SwapDexLogo[] = [
  { id: "jupiter", name: "Jupiter", src: dexLogo("jupiter.png") },
  { id: "raydium", name: "Raydium", src: dexLogo("raydium.png") },
  { id: "orca", name: "Orca", src: dexLogo("orca.png") },
  { id: "meteora", name: "Meteora", src: dexLogo("meteora.png") },
  { id: "phoenix", name: "Phoenix", src: dexLogo("phoenix.png") },
  { id: "lifinity", name: "Lifinity", src: dexLogo("lifinity.png") },
  { id: "pumpfun", name: "Pump.fun", src: dexLogo("pumpfun.png") },
  { id: "sanctum", name: "Sanctum", src: dexLogo("sanctum.png") },
  { id: "openbook", name: "OpenBook", src: dexLogo("openbook.png") },
];
