import type { Metadata } from "next";

import { SwapPageClient } from "@/components/swap/swap-page-client";

export const metadata: Metadata = {
  title: "Swap",
  description:
    "Swap SOL, USDC, and listed Slotto project tokens with creator royalties and the standard Slotto platform fee.",
  robots: { index: false, follow: false },
};

export default function SwapPage() {
  return <SwapPageClient />;
}
