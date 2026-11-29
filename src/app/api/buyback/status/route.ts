import { NextResponse } from "next/server";

import { isTeamVaultSignerConfigured } from "@/lib/lottery/team-vault-wallet";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    vaultSignerConfigured: isTeamVaultSignerConfigured(),
  });
}
