import { solscanTxUrl } from "@/lib/lottery/config";
import { getSiteUrl } from "@/lib/site-metadata";
import { swapTokenByMint } from "@/lib/swap/config";
import { sumProjectRoyalties } from "@/lib/swap/trades-db";
import { resolveTokenDisplays } from "@/lib/token-display-cache";
import { fetchTokenUsdPrices } from "@/lib/token-usd-prices";
import { prisma } from "@/lib/prisma";

import { buyerLabelForWallet } from "./buyer-label";
import { discordTicketBotConfigured } from "./config";
import { postEmbedToChannel } from "./discord-channel";
import { ensureDiscordSwapNotifyTable } from "./ensure-discord-swap-notify-table";
import { resolveDiscordNotifyChannelIds } from "./notify-channels";

export type SwapTradeNotifyInput = {
  /** Settle (vault Jupiter) signature — idempotency key. */
  signature: string;
  wallet: string;
  inputMint: string;
  outputMint: string;
  inputSymbol: string;
  outputSymbol: string;
  inputAmount: string;
  outputAmount: string;
  inputDecimals: number;
  outputDecimals: number;
  royaltyMint: string | null;
  royaltyAmount: string | null;
  royaltySymbol: string | null;
  royaltyDecimals: number;
  donationPercent: number;
  projectMint: string | null;
};

function discordSiteBase(siteUrl?: string): string {
  const raw = (siteUrl ?? getSiteUrl()).replace(/\/$/, "") || "https://www.slotto.gg";
  try {
    const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (u.hostname === "slotto.gg") u.hostname = "www.slotto.gg";
    return u.origin;
  } catch {
    return "https://www.slotto.gg";
  }
}

function discordImageUrl(
  raw: string | null | undefined,
  siteUrl: string,
): string | null {
  const v = raw?.trim();
  if (!v) return null;
  if (v.startsWith("https://") || v.startsWith("http://")) {
    try {
      const u = new URL(v);
      if (u.hostname === "slotto.gg") u.hostname = "www.slotto.gg";
      return u.toString();
    } catch {
      return null;
    }
  }
  if (v.startsWith("/") && !v.startsWith("//")) {
    return `${discordSiteBase(siteUrl)}${v}`;
  }
  return null;
}

function formatUnits(amount: string | bigint, decimals: number): string {
  let raw: bigint;
  try {
    raw = typeof amount === "bigint" ? amount : BigInt(amount || "0");
  } catch {
    return "0";
  }
  const neg = raw < BigInt(0);
  const v = neg ? -raw : raw;
  const base = BigInt(10) ** BigInt(Math.max(0, decimals));
  const whole = v / base;
  const frac = v % base;
  const fracStr = frac
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "")
    .slice(0, 6);
  const body = fracStr ? `${whole.toString()}.${fracStr}` : whole.toString();
  return neg ? `-${body}` : body;
}

function formatUsd(n: number | null): string | null {
  if (n == null || !Number.isFinite(n)) return null;
  if (n >= 1000) {
    return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  if (n >= 1) {
    return `$${n.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `$${n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`;
}

function royaltyHumanUsd(
  amountRaw: string,
  decimals: number,
  priceUsd: number | null,
): string | null {
  if (priceUsd == null || !Number.isFinite(priceUsd)) return null;
  try {
    const raw = BigInt(amountRaw || "0");
    const base = BigInt(10) ** BigInt(Math.max(0, decimals));
    const human = Number(raw) / Number(base);
    if (!Number.isFinite(human)) return null;
    return formatUsd(human * priceUsd);
  } catch {
    return null;
  }
}

function buildSwapTradeEmbed(
  opts: {
    traderLabel: string;
    inputSymbol: string;
    outputSymbol: string;
    inputAmountUi: string;
    outputAmountUi: string;
    royaltyLabel: string;
    royaltiesToDateLabel: string;
    donationPercent: number;
    projectLabel: string;
    tokenImageUrl: string | null;
    signature: string;
  },
  siteUrl: string,
  media: "full" | "none" = "full",
) {
  const tokenIcon = discordImageUrl(opts.tokenImageUrl, siteUrl);
  const embed: Record<string, unknown> = {
    title: "🔄 New Slotto Swap",
    description: `Someone just swapped **${opts.inputAmountUi} ${opts.inputSymbol}** → **${opts.outputAmountUi} ${opts.outputSymbol}**${
      opts.donationPercent > 0
        ? ` and donated **${opts.donationPercent}%** to **${opts.projectLabel}**.`
        : "."
    }`,
    color: 0x5ec8ff,
    ...(media === "full" && tokenIcon ? { thumbnail: { url: tokenIcon } } : {}),
    author: {
      name: opts.projectLabel,
      ...(media === "full" && tokenIcon ? { icon_url: tokenIcon } : {}),
    },
    fields: [
      { name: "Trader", value: opts.traderLabel, inline: true },
      {
        name: "Total swapped",
        value: `${opts.inputAmountUi} ${opts.inputSymbol} → ${opts.outputAmountUi} ${opts.outputSymbol}`,
        inline: true,
      },
      {
        name: "Royalty paid",
        value: opts.royaltyLabel,
        inline: true,
      },
      {
        name: "Project royalties to date",
        value: opts.royaltiesToDateLabel,
        inline: true,
      },
      {
        name: "Transaction",
        value: `[View on Solscan](${solscanTxUrl(opts.signature)})`,
        inline: false,
      },
    ],
    timestamp: new Date().toISOString(),
  };
  return embed;
}

async function alreadyPosted(signature: string): Promise<boolean> {
  await ensureDiscordSwapNotifyTable();
  const rows = await prisma.$queryRawUnsafe<Array<{ signature: string }>>(
    `SELECT "signature" FROM "DiscordSwapTradeNotify" WHERE "signature" = $1 LIMIT 1`,
    signature,
  );
  return Boolean(rows[0]);
}

async function markPosted(signature: string): Promise<void> {
  await ensureDiscordSwapNotifyTable();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "DiscordSwapTradeNotify" ("signature", "postedAt")
     VALUES ($1, NOW())
     ON CONFLICT ("signature") DO NOTHING`,
    signature,
  );
}

/** Fan out a swap-fill embed to every /slotto-setup guild (idempotent by settle sig). */
export async function notifyDiscordSwapTrade(
  input: SwapTradeNotifyInput,
): Promise<{ posted: number; skipped: boolean }> {
  if (!discordTicketBotConfigured()) {
    return { posted: 0, skipped: true };
  }

  const signature = input.signature.trim();
  const wallet = input.wallet.trim();
  if (!signature || !wallet) {
    throw new Error("signature and wallet required");
  }

  if (await alreadyPosted(signature)) {
    return { posted: 0, skipped: true };
  }

  const channelIds = await resolveDiscordNotifyChannelIds();
  if (channelIds.length === 0) {
    await markPosted(signature);
    return { posted: 0, skipped: false };
  }

  const projectMint =
    input.projectMint?.trim() ||
    input.royaltyMint?.trim() ||
    null;
  const projectToken = projectMint ? swapTokenByMint(projectMint) : undefined;
  const royaltyMint = input.royaltyMint?.trim() || projectMint;
  const royaltyDecimals =
    input.royaltyDecimals ||
    (royaltyMint ? swapTokenByMint(royaltyMint)?.decimals : undefined) ||
    projectToken?.decimals ||
    9;
  const royaltySymbol =
    input.royaltySymbol?.trim() ||
    (royaltyMint ? swapTokenByMint(royaltyMint)?.symbol : undefined) ||
    projectToken?.symbol ||
    "TOKEN";
  const projectLabel =
    projectToken?.name && projectToken.name !== projectToken.symbol
      ? `${projectToken.symbol} (${projectToken.name})`
      : projectToken?.symbol ||
        input.outputSymbol ||
        input.inputSymbol ||
        "Project";

  const [traderLabel, displays, priceMap, royalties] = await Promise.all([
    buyerLabelForWallet(wallet),
    projectMint
      ? resolveTokenDisplays([projectMint])
      : Promise.resolve(new Map()),
    royaltyMint
      ? fetchTokenUsdPrices([royaltyMint])
      : Promise.resolve(new Map<string, number | null>()),
    projectMint
      ? sumProjectRoyalties(projectMint)
      : Promise.resolve({ royaltyAmount: "0", tradeCount: 0 }),
  ]);

  const tokenImageUrl =
    (projectMint ? displays.get(projectMint)?.imageUrl : null) ?? null;
  const priceUsd =
    royaltyMint != null ? (priceMap.get(royaltyMint) ?? null) : null;

  const royaltyRaw = input.royaltyAmount?.trim() || "0";
  const royaltyUi = formatUnits(royaltyRaw, royaltyDecimals);
  const royaltyUsd = royaltyHumanUsd(royaltyRaw, royaltyDecimals, priceUsd);
  const royaltyLabel =
    royaltyRaw === "0"
      ? "—"
      : royaltyUsd
        ? `${royaltyUi} ${royaltySymbol} (${royaltyUsd})`
        : `${royaltyUi} ${royaltySymbol}`;

  const totalUi = formatUnits(royalties.royaltyAmount, royaltyDecimals);
  const totalUsd = royaltyHumanUsd(
    royalties.royaltyAmount,
    royaltyDecimals,
    priceUsd,
  );
  const royaltiesToDateLabel =
    royalties.royaltyAmount === "0"
      ? "—"
      : totalUsd
        ? `${totalUi} ${royaltySymbol} (${totalUsd}) · ${royalties.tradeCount} swaps`
        : `${totalUi} ${royaltySymbol} · ${royalties.tradeCount} swaps`;

  const siteUrl = discordSiteBase();
  const embedOpts = {
    traderLabel,
    inputSymbol: input.inputSymbol || "IN",
    outputSymbol: input.outputSymbol || "OUT",
    inputAmountUi: formatUnits(input.inputAmount, input.inputDecimals),
    outputAmountUi: formatUnits(input.outputAmount, input.outputDecimals),
    royaltyLabel,
    royaltiesToDateLabel,
    donationPercent: input.donationPercent,
    projectLabel,
    tokenImageUrl,
    signature,
  };
  const embed = buildSwapTradeEmbed(embedOpts, siteUrl, "full");
  const embedPlain = buildSwapTradeEmbed(embedOpts, siteUrl, "none");

  let posted = 0;
  const failures: string[] = [];
  for (const channelId of channelIds) {
    try {
      try {
        await postEmbedToChannel(channelId, embed, siteUrl);
      } catch (first) {
        console.warn(
          "[discord swap] embed media failed, retrying plain:",
          first instanceof Error ? first.message : first,
        );
        await postEmbedToChannel(channelId, embedPlain, siteUrl);
      }
      posted += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failures.push(`${channelId}: ${msg}`);
    }
  }

  if (posted > 0) {
    await markPosted(signature);
  }

  if (failures.length > 0) {
    console.warn("[discord swap] partial post failures:", failures.join("; "));
  }
  if (posted === 0 && failures.length > 0) {
    throw new Error(`Discord swap post failed: ${failures.join("; ")}`);
  }

  return { posted, skipped: false };
}
