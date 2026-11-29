import { NextResponse } from "next/server";

import { loadFounderSession } from "@/lib/founder/access";
import { projectSlugForFounderMint } from "@/lib/founder/config";
import { prisma } from "@/lib/prisma";
import { resolveSwapProjectTokens } from "@/lib/swap/royalties-wallets-db";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await loadFounderSession();
  const tokens = await resolveSwapProjectTokens();
  const managed = tokens.filter((t) =>
    session.isGlobalFounder ? true : session.managedMints.includes(t.mint),
  );

  const mints = managed.map((t) => t.mint);
  const projects =
    mints.length > 0
      ? await prisma.project.findMany({
          where: { tokenMint: { in: mints } },
          select: { slug: true, name: true, tokenMint: true },
        })
      : [];

  const byMint = new Map(
    projects
      .filter((p) => p.tokenMint)
      .map((p) => [p.tokenMint!.trim(), p] as const),
  );

  return NextResponse.json({
    ok: true,
    loggedIn: session.loggedIn,
    hasDiscord: session.hasDiscord,
    discordUsername: session.discordUsername,
    isGlobalFounder: session.isGlobalFounder,
    managedSlugs: session.managedSlugs,
    managedMints: session.managedMints,
    projects: managed.map((t) => {
      const p = byMint.get(t.mint);
      return {
        mint: t.mint,
        symbol: t.symbol,
        name: p?.name ?? t.name,
        slug: p?.slug ?? projectSlugForFounderMint(t.mint),
        royaltiesWallet: t.royaltiesWallet?.trim() || null,
      };
    }),
  });
}
