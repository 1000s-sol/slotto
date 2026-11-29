import { NextResponse } from "next/server";

import { getTeamVaultSignerStatus } from "@/lib/lottery/team-vault-wallet";

export const dynamic = "force-dynamic";

export async function GET() {
  const status = getTeamVaultSignerStatus();
  return NextResponse.json({
    ok: true,
    vaultSignerConfigured: status.configured,
    ...(status.configured
      ? { vault: status.pubkey }
      : {
          reason: status.reason,
          expectedVault: status.expectedVault,
          ...(status.loadedPubkey
            ? { loadedPubkey: status.loadedPubkey }
            : {}),
        }),
  });
}
