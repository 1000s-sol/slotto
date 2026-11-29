import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { resolveMintTokenProgram } from "./mint-token-program";
import type { BuybackQuotePayload } from "./buyback-quote";
import { loadTeamVaultKeypair, teamVaultPubkey } from "./team-vault-wallet";

export type BuiltBuybackTx = {
  transactionBase64: string;
  quote: BuybackQuotePayload;
};

export async function buildFounderBuybackTransaction(opts: {
  connection: Connection;
  quote: BuybackQuotePayload;
}): Promise<BuiltBuybackTx> {
  const vaultKp = loadTeamVaultKeypair();
  if (!vaultKp) {
    throw new Error(
      "Buyback vault signer is not configured (set LOTTERY_TEAM_VAULT_SECRET_KEY)",
    );
  }

  const vault = teamVaultPubkey();
  if (!vaultKp.publicKey.equals(vault)) {
    throw new Error("Vault signer mismatch");
  }

  const buyer = new PublicKey(opts.quote.buyer);
  const mint = new PublicKey(opts.quote.mint);
  const amount = BigInt(opts.quote.tokenAmountRaw);
  const lamports = BigInt(opts.quote.lamports);
  if (amount <= BigInt(0) || lamports <= BigInt(0)) {
    throw new Error("Invalid buyback amounts");
  }

  const tokenProgram = await resolveMintTokenProgram(opts.connection, mint);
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

  const vaultBal = await opts.connection.getTokenAccountBalance(
    vaultAta,
    "confirmed",
  );
  const vaultRaw = BigInt(vaultBal.value.amount);
  if (vaultRaw < amount) {
    throw new Error("Vault balance changed — refresh and try again");
  }

  const { blockhash } = await opts.connection.getLatestBlockhash("confirmed");

  const ixs = [
    SystemProgram.transfer({
      fromPubkey: buyer,
      toPubkey: vault,
      lamports,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      buyer,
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
      amount,
      opts.quote.decimals,
      [],
      tokenProgram,
    ),
  ];

  const message = new TransactionMessage({
    payerKey: buyer,
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message();

  const tx = new VersionedTransaction(message);
  tx.sign([vaultKp]);

  return {
    transactionBase64: Buffer.from(
      tx.serialize({ requireAllSignatures: false }),
    ).toString("base64"),
    quote: opts.quote,
  };
}
