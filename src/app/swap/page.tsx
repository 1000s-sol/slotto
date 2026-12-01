import type { Metadata } from "next";

import { SwapPageClient } from "@/components/swap/swap-page-client";
import {
  getSiteUrl,
  SITE_NAME,
  siteShareImageUrl,
} from "@/lib/site-metadata";

const siteUrl = getSiteUrl().replace(/\/$/, "");
const pageUrl = `${siteUrl}/swap`;
const title = "Slotto Swap (Beta)";
const description =
  "Token swap with enforced project royalties. Trade SOL, USDC, and Slotto project tokens that have a founder donation wallet — choose 2–10% of the project-token side and 100% of that cut goes to the project.";

const shareImage = `${siteShareImageUrl(siteUrl)}&swap=1`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: pageUrl },
  openGraph: {
    type: "website",
    url: pageUrl,
    siteName: SITE_NAME,
    title: `${title} · ${SITE_NAME}`,
    description,
    images: [
      {
        url: shareImage,
        width: 1254,
        height: 1254,
        alt: "Slotto Swap — token swap with enforced project royalties",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${title} · ${SITE_NAME}`,
    description,
    images: [
      {
        url: shareImage,
        alt: "Slotto Swap — token swap with enforced project royalties",
      },
    ],
  },
};

export default function SwapPage() {
  return <SwapPageClient />;
}
