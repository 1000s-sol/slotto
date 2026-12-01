import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  AddressLookupTableAccount,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import { resolveMintTokenProgram } from "@/lib/lottery/mint-token-program";
import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import {
  loadTeamVaultKeypair,
  teamVaultPubkey,
} from "@/lib/lottery/team-vault-wallet";
import { SWAP_PLATFORM_FEE_WALLET } from "@/lib/swap/config";
import {
  fetchJupiterQuote,
  fetchJupiterSwapInstructions,
  fetchUltraSwapOrder,
  type JupiterInstruction,
} from "@/lib/swap/jupiter";
import {
  isWrappedSolMint,
  type SwapQuotePayload,
} from "@/lib/swap/swap-quote";

function ixFromJupiter(raw: JupiterInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(raw.programId),
    keys: raw.accounts.map((a) => ({
      pubkey: new PublicKey(a.pubkey),
      isSigner: a.isSigner,
      isWritable: a.isWritable,
    })),
    data: Buffer.from(raw.data, "base64"),
  });
}

async function loadLookupTables(
  connection: Connection,
  addresses: string[],
): Promise<AddressLookupTableAccount[]> {
  if (addresses.length === 0) return [];
  const infos = await connection.getMultipleAccountsInfo(
    addresses.map((a) => new PublicKey(a)),
  );
  const out: AddressLookupTableAccount[] = [];
  for (let i = 0; i < addresses.length; i += 1) {
    const info = infos[i];
    if (!info) continue;
    out.push(
      new AddressLookupTableAccount({
        key: new PublicKey(addresses[i]!),
        state: AddressLookupTableAccount.deserialize(info.data),
      }),
    );
  }
  return out;
}

async function sendAndConfirmVaultTx(
  connection: Connection,
  vaultKp: Keypair,
  ixs: TransactionInstruction[],
  lookups: AddressLookupTableAccount[] = [],
): Promise<string> {
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: vaultKp.publicKey,
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message(lookups);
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
    throw new Error("Vault settlement transaction failed on-chain");
  }
  return signature;
}

async function runJupiterAsVault(
  connection: Connection,
  vaultKp: Keypair,
  quote: SwapQuotePayload,
  jupiterIn: bigint,
): Promise<string> {
  const vault = vaultKp.publicKey.toBase58();

  try {
    const ultra = await fetchUltraSwapOrder({
      inputMint: quote.inputMint,
      outputMint: quote.outputMint,
      amount: jupiterIn,
      taker: vault,
      slippageBps: 100,
    });
    const vtx = VersionedTransaction.deserialize(
      Buffer.from(ultra.transactionBase64, "base64"),
    );
    vtx.sign([vaultKp]);
    const signature = await connection.sendRawTransaction(vtx.serialize(), {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");
    const conf = await connection.confirmTransaction(
      { signature, blockhash, lastValidBlockHeight },
      "confirmed",
    );
    if (conf.value.err) {
      throw new Error("Jupiter swap failed on-chain");
    }
    return signature;
  } catch {
    const { quote: jupQuote } = await fetchJupiterQuote({
      inputMint: quote.inputMint,
      outputMint: quote.outputMint,
      amount: jupiterIn,
      slippageBps: 100,
    });
    const jup = await fetchJupiterSwapInstructions({
      quote: { ...jupQuote, inAmount: jupiterIn.toString() },
      userPublicKey: vault,
      slippageBps: 100,
    });
    const ixs: TransactionInstruction[] = [
      ...(jup.computeBudgetInstructions ?? []).map(ixFromJupiter),
      ...(jup.setupInstructions ?? []).map(ixFromJupiter),
      ixFromJupiter(jup.swapInstruction),
    ];
    if (jup.cleanupInstruction) {
      ixs.push(ixFromJupiter(jup.cleanupInstruction));
    }
    const lookups = await loadLookupTables(
      connection,
      jup.addressLookupTableAddresses ?? [],
    );
    return sendAndConfirmVaultTx(connection, vaultKp, ixs, lookups);
  }
}

/**
 * After deposit is verified: vault swaps via Jupiter, pays royalty + user out,
 * forwards platform fee. Returns the primary settle signature.
 */
export async function executeVaultSwap(
  quote: SwapQuotePayload,
): Promise<{ settleTxSignature: string; userOutAmount: string }> {
  const vaultKp = loadTeamVaultKeypair();
  if (!vaultKp) {
    throw new Error("Swap vault signer is not configured");
  }
  const vaultPk = teamVaultPubkey();
  if (!vaultKp.publicKey.equals(vaultPk)) {
    throw new Error("Vault signer mismatch");
  }

  const user = new PublicKey(quote.user);
  const outputMint = new PublicKey(quote.outputMint);
  const jupiterIn = BigInt(quote.jupiterInAmount);
  const platformFee = BigInt(quote.platformFeeLamports);
  const royaltyAmount = BigInt(quote.royaltyAmount || "0");

  return withLotteryServerRpc(async (connection) => {
    // Input-side royalty (selling project token).
    if (
      quote.royaltySide === "input" &&
      royaltyAmount > BigInt(0) &&
      quote.royaltyMint &&
      quote.royaltyWallet
    ) {
      const mint = new PublicKey(quote.royaltyMint);
      const royaltyWallet = new PublicKey(quote.royaltyWallet);
      const tokenProgram = await resolveMintTokenProgram(connection, mint);
      if (!tokenProgram) throw new Error("Unsupported royalty mint program");
      const vaultAta = getAssociatedTokenAddressSync(
        mint,
        vaultPk,
        false,
        tokenProgram,
      );
      const destAta = getAssociatedTokenAddressSync(
        mint,
        royaltyWallet,
        true,
        tokenProgram,
      );
      await sendAndConfirmVaultTx(connection, vaultKp, [
        createAssociatedTokenAccountIdempotentInstruction(
          vaultPk,
          destAta,
          royaltyWallet,
          mint,
          tokenProgram,
        ),
        createTransferCheckedInstruction(
          vaultAta,
          mint,
          destAta,
          vaultPk,
          royaltyAmount,
          quote.inputDecimals,
          [],
          tokenProgram,
        ),
      ]);
    }

    const swapSig = await runJupiterAsVault(
      connection,
      vaultKp,
      quote,
      jupiterIn,
    );

    let userOut = BigInt(quote.userOutAmount);
    const outDecimals = quote.outputDecimals;

    // Output-side royalty (buying project token).
    if (
      quote.royaltySide === "output" &&
      royaltyAmount > BigInt(0) &&
      quote.royaltyMint &&
      quote.royaltyWallet
    ) {
      const mint = new PublicKey(quote.royaltyMint);
      const royaltyWallet = new PublicKey(quote.royaltyWallet);
      const tokenProgram = await resolveMintTokenProgram(connection, mint);
      if (!tokenProgram) throw new Error("Unsupported royalty mint program");
      const vaultAta = getAssociatedTokenAddressSync(
        mint,
        vaultPk,
        false,
        tokenProgram,
      );
      const destAta = getAssociatedTokenAddressSync(
        mint,
        royaltyWallet,
        true,
        tokenProgram,
      );
      await sendAndConfirmVaultTx(connection, vaultKp, [
        createAssociatedTokenAccountIdempotentInstruction(
          vaultPk,
          destAta,
          royaltyWallet,
          mint,
          tokenProgram,
        ),
        createTransferCheckedInstruction(
          vaultAta,
          mint,
          destAta,
          vaultPk,
          royaltyAmount,
          outDecimals,
          [],
          tokenProgram,
        ),
      ]);
    }

    const payoutIxs: TransactionInstruction[] = [];

    if (isWrappedSolMint(quote.outputMint)) {
      if (userOut > BigInt(0)) {
        payoutIxs.push(
          SystemProgram.transfer({
            fromPubkey: vaultPk,
            toPubkey: user,
            lamports: userOut,
          }),
        );
      }
    } else {
      const tokenProgram = await resolveMintTokenProgram(connection, outputMint);
      if (!tokenProgram) throw new Error("Unsupported output mint program");
      const vaultAta = getAssociatedTokenAddressSync(
        outputMint,
        vaultPk,
        false,
        tokenProgram,
      );
      const userAta = getAssociatedTokenAddressSync(
        outputMint,
        user,
        false,
        tokenProgram,
      );
      const bal = await connection.getTokenAccountBalance(vaultAta, "confirmed");
      const available = BigInt(bal.value.amount);
      if (available < userOut) userOut = available;
      if (userOut <= BigInt(0)) {
        throw new Error("No swap output available to pay user");
      }
      payoutIxs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          vaultPk,
          userAta,
          user,
          outputMint,
          tokenProgram,
        ),
        createTransferCheckedInstruction(
          vaultAta,
          outputMint,
          userAta,
          vaultPk,
          userOut,
          outDecimals,
          [],
          tokenProgram,
        ),
      );
    }

    if (platformFee > BigInt(0)) {
      payoutIxs.push(
        SystemProgram.transfer({
          fromPubkey: vaultPk,
          toPubkey: new PublicKey(SWAP_PLATFORM_FEE_WALLET),
          lamports: platformFee,
        }),
      );
    }

    const payoutSig = await sendAndConfirmVaultTx(
      connection,
      vaultKp,
      payoutIxs,
    );

    return {
      settleTxSignature: payoutSig || swapSig,
      userOutAmount: userOut.toString(),
    };
  });
}
