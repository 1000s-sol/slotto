import { readProfileSessionCookie } from "@/lib/profile-session";
import { prisma } from "@/lib/prisma";
import {
  canManageMintAsFounder,
  canManageProjectAsFounder,
  FOUNDER_DISCORD_BY_PROJECT_SLUG,
  isGlobalFounderDiscordId,
  projectSlugForFounderMint,
} from "@/lib/founder/config";
import { ensureProjectRoyaltiesWalletColumn } from "@/lib/ensure-project-royalties-wallet-column";
import { SWAP_PROJECT_TOKENS } from "@/lib/swap/config";

export type FounderSession = {
  loggedIn: boolean;
  hasDiscord: boolean;
  discordId: string | null;
  discordUsername: string | null;
  isGlobalFounder: boolean;
  /** Project slugs this Discord may manage (all when global). */
  managedSlugs: string[];
  /** Swap/project mints this Discord may manage. */
  managedMints: string[];
};

export async function loadFounderSession(): Promise<FounderSession> {
  const profileId = await readProfileSessionCookie();
  if (!profileId) {
    return {
      loggedIn: false,
      hasDiscord: false,
      discordId: null,
      discordUsername: null,
      isGlobalFounder: false,
      managedSlugs: [],
      managedMints: [],
    };
  }

  const row = await prisma.userProfile.findUnique({
    where: { id: profileId },
    select: {
      discordId: true,
      discordUsername: true,
      discordDisplayName: true,
    },
  });

  const discordId = row?.discordId?.trim() || null;
  const hasDiscord = !!discordId;
  const isGlobal = isGlobalFounderDiscordId(discordId);

  const managedSlugs: string[] = [];
  const managedMints: string[] = [];

  if (discordId) {
    if (isGlobal) {
      await ensureProjectRoyaltiesWalletColumn();
      const projects = await prisma.project.findMany({
        where: { tokenMint: { not: null } },
        select: { slug: true, tokenMint: true },
      });
      for (const p of projects) {
        managedSlugs.push(p.slug);
        if (p.tokenMint?.trim()) managedMints.push(p.tokenMint.trim());
      }
      for (const t of SWAP_PROJECT_TOKENS) {
        if (!managedMints.includes(t.mint)) managedMints.push(t.mint);
        const slug = projectSlugForFounderMint(t.mint);
        if (slug && !managedSlugs.includes(slug)) managedSlugs.push(slug);
      }
    } else {
      for (const [slug, founderId] of Object.entries(
        FOUNDER_DISCORD_BY_PROJECT_SLUG,
      )) {
        if (founderId !== discordId) continue;
        managedSlugs.push(slug);
      }
      // Buyback tokens often aren't on the swap list — resolve mints from Project rows.
      if (managedSlugs.length > 0) {
        const projects = await prisma.project.findMany({
          where: { slug: { in: managedSlugs } },
          select: { tokenMint: true },
        });
        for (const p of projects) {
          const mint = p.tokenMint?.trim();
          if (mint && !managedMints.includes(mint)) managedMints.push(mint);
        }
      }
      for (const t of SWAP_PROJECT_TOKENS) {
        if (
          canManageMintAsFounder({
            discordId,
            mint: t.mint,
          })
        ) {
          if (!managedMints.includes(t.mint)) managedMints.push(t.mint);
        }
      }
    }
  }

  return {
    loggedIn: true,
    hasDiscord,
    discordId,
    discordUsername:
      row?.discordDisplayName?.trim() ||
      row?.discordUsername?.trim() ||
      null,
    isGlobalFounder: isGlobal,
    managedSlugs,
    managedMints,
  };
}

export function founderCanManageSlug(
  session: FounderSession,
  slug: string | null | undefined,
): boolean {
  if (!session.discordId) return false;
  if (session.isGlobalFounder) return true;
  return canManageProjectAsFounder({
    discordId: session.discordId,
    projectSlug: slug,
  });
}

export function founderCanManageMint(
  session: FounderSession,
  mint: string | null | undefined,
  projectSlug?: string | null,
): boolean {
  if (!session.discordId) return false;
  if (session.isGlobalFounder) return true;
  const m = mint?.trim();
  if (m && session.managedMints.includes(m)) return true;
  const slug = projectSlug?.trim();
  if (slug && session.managedSlugs.includes(slug)) return true;
  return canManageMintAsFounder({
    discordId: session.discordId,
    mint,
    projectSlug,
  });
}
