import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { resolveMintTokenProgram } from "./mint-token-program";
import { withLotteryServerRpc } from "./server-rpc";
import { loadTeamVaultKeypair, teamVaultPubkey } from "./team-vault-wallet";

/** Server-signed SPL payout after founder SOL payment is verified. */
export async function payoutBuybackTokens(opts: {
  buyerWallet: string;
  mint: string;
  tokenAmountRaw: bigint;
  decimals: number;
}): Promise<string> {
  const vaultKp = loadTeamVaultKeypair();
  if (!vaultKp) {
    throw new Error("Buyback vault signer is not configured");
  }
  const vault = teamVaultPubkey();
  if (!vaultKp.publicKey.equals(vault)) {
    throw new Error("Vault signer mismatch");
  }

  const buyer = new PublicKey(opts.buyerWallet);
  const mint = new PublicKey(opts.mint);
  if (opts.tokenAmountRaw <= BigInt(0)) {
    throw new Error("Invalid token amount");
  }

  return withLotteryServerRpc(async (connection) => {
    const tokenProgram = await resolveMintTokenProgram(connection, mint);
    if (!tokenProgram) {
      throw new Error("Unsupported token mint program");
    }

    const vaultAta = getAssociatedTokenAddressSync(
      mint,
      vault,
      false,
      tokenProgram,
    );
    const buyerAta = getAssociatedTokenAddressSync(
      mint,
      buyer,
      false,
      tokenProgram,
    );

    const vaultBal = await connection.getTokenAccountBalance(
      vaultAta,
      "confirmed",
    );
    if (BigInt(vaultBal.value.amount) < opts.tokenAmountRaw) {
      throw new Error("Vault balance changed — contact support with your SOL tx");
    }

    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");

    const message = new TransactionMessage({
      payerKey: vault,
      recentBlockhash: blockhash,
      instructions: [
        createAssociatedTokenAccountIdempotentInstruction(
          vault,
          buyerAta,
          buyer,
          mint,
          tokenProgram,
        ),
        createTransferCheckedInstruction(
          vaultAta,
          mint,
          buyerAta,
          vault,
          opts.tokenAmountRaw,
          opts.decimals,
          [],
          tokenProgram,
        ),
      ],
    }).compileToV0Message();

    const tx = new VersionedTransaction(message);
    tx.sign([vaultKp]);

    const signature = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });

    const conf = await connection.confirmTransaction(
      { signature, blockhash, lastValidBlockHeight },
      "confirmed",
    );
    if (conf.value.err) {
      throw new Error("Token payout failed on-chain");
    }
    return signature;
  });
}
