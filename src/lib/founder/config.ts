import { SWAP_EMPIRE_MINT } from "@/lib/swap/config";

/** Solana Deads project token mint (swap list). */
const SWAP_DEADS_MINT = "DEADsWJZaonaiZPFkrqEEBGf43mzA5uHeHpwgy9dW666";

/**
 * Central founder auth — sees every project’s buyback + royalties controls.
 * Add IDs here when you paste them in chat.
 */
export const FOUNDER_GLOBAL_DISCORD_IDS = new Set<string>([
  "931160720261939230", // Tom
]);

/**
 * One Discord ID per project slug. Buybacks / royalties stay gated until set.
 */
export const FOUNDER_DISCORD_BY_PROJECT_SLUG: Readonly<Record<string, string>> =
  {
    "ugly-ape-squad": "818256918769958912", // Ugly Ape Squad founder
    "the-rejects": "723728290002763798", // The Rejects founder
    "mnk3y-labs": "890995564949434468", // Mnk3ys founder
    lunarverse: "1194079661794263090", // Lunarverse founder
    "solana-deads": "898793340693266442", // Solana Deads founder
    "omerta-empire-city": "308756045835272192", // Mike (Omerta Empire City)
    "crouton-jones": "684228965874794499", // Crouton Jones (CJT)
  };

/** Crouton Jones / $CJT mint (buyback inventory). */
const CJT_MINT = "7ztGsbEkbSzeeUgm3SwCp6hkmaJe3Gwi4zgvANKSfYML";

/** Mint → project slug when a buyback row has no slug yet. */
export const FOUNDER_PROJECT_SLUG_BY_MINT: Readonly<Record<string, string>> = {
  [SWAP_EMPIRE_MINT]: "omerta-empire-city",
  [SWAP_DEADS_MINT]: "solana-deads",
  [CJT_MINT]: "crouton-jones",
};

export function isGlobalFounderDiscordId(discordId: string | null | undefined): boolean {
  const id = discordId?.trim();
  return !!id && FOUNDER_GLOBAL_DISCORD_IDS.has(id);
}

export function founderDiscordIdForProjectSlug(
  slug: string | null | undefined,
): string | null {
  const key = slug?.trim();
  if (!key) return null;
  return FOUNDER_DISCORD_BY_PROJECT_SLUG[key] ?? null;
}

export function projectSlugForFounderMint(
  mint: string | null | undefined,
): string | null {
  const key = mint?.trim();
  if (!key) return null;
  return FOUNDER_PROJECT_SLUG_BY_MINT[key] ?? null;
}

/** True when we have a project Discord founder ID on file (public “verified” tick). */
export function projectHasFounderDiscordConfigured(opts: {
  projectSlug?: string | null;
  mint?: string | null;
}): boolean {
  const slug =
    opts.projectSlug?.trim() || projectSlugForFounderMint(opts.mint) || null;
  if (!slug) return false;
  return Boolean(FOUNDER_DISCORD_BY_PROJECT_SLUG[slug]);
}

export function canManageProjectAsFounder(opts: {
  discordId: string | null | undefined;
  projectSlug: string | null | undefined;
}): boolean {
  if (isGlobalFounderDiscordId(opts.discordId)) return true;
  const id = opts.discordId?.trim();
  const slug = opts.projectSlug?.trim();
  if (!id || !slug) return false;
  return FOUNDER_DISCORD_BY_PROJECT_SLUG[slug] === id;
}

export function canManageMintAsFounder(opts: {
  discordId: string | null | undefined;
  mint: string | null | undefined;
  projectSlug?: string | null | undefined;
}): boolean {
  if (isGlobalFounderDiscordId(opts.discordId)) return true;
  const slug =
    opts.projectSlug?.trim() || projectSlugForFounderMint(opts.mint) || null;
  return canManageProjectAsFounder({
    discordId: opts.discordId,
    projectSlug: slug,
  });
}
