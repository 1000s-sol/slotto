import type { Metadata } from "next";

import { SwapPageClient } from "@/components/swap/swap-page-client";

export const metadata: Metadata = {
  title: "Swap",
  description:
    "Swap SOL, USDC, and listed Slotto project tokens. Donate 2–10% of the project-token side to the founder wallet — NFT-style support for token trades.",
  robots: { index: false, follow: false },
};

export default function SwapPage() {
  return <SwapPageClient />;
}
