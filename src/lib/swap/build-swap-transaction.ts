import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  AddressLookupTableAccount,
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";

import {
  SWAP_PLATFORM_FEE_LAMPORTS,
  SWAP_PLATFORM_FEE_WALLET,
  type SwapToken,
} from "./config";
import {
  fetchJupiterSwapInstructions,
  planSwapQuote,
  type JupiterInstruction,
  type SwapFeePlan,
} from "./jupiter";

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

function empireRoyaltyTransferIxs(opts: {
  owner: PublicKey;
  mint: PublicKey;
  royaltyWallet: PublicKey;
  amount: bigint;
}): TransactionInstruction[] {
  const ownerAta = getAssociatedTokenAddressSync(
    opts.mint,
    opts.owner,
    false,
    TOKEN_PROGRAM_ID,
  );
  const destAta = getAssociatedTokenAddressSync(
    opts.mint,
    opts.royaltyWallet,
    true,
    TOKEN_PROGRAM_ID,
  );
  return [
    createAssociatedTokenAccountIdempotentInstruction(
      opts.owner,
      destAta,
      opts.royaltyWallet,
      opts.mint,
      TOKEN_PROGRAM_ID,
    ),
    createTransferInstruction(
      ownerAta,
      destAta,
      opts.owner,
      opts.amount,
      [],
      TOKEN_PROGRAM_ID,
    ),
  ];
}

export type BuiltSwapTx = {
  plan: SwapFeePlan;
  transactionBase64: string;
};

export async function buildSwapVersionedTransaction(opts: {
  connection: Connection;
  userPublicKey: string;
  input: SwapToken;
  output: SwapToken;
  amount: bigint;
  royaltiesBps: number;
  slippageBps?: number;
}): Promise<BuiltSwapTx> {
  const user = new PublicKey(opts.userPublicKey);
  const plan = await planSwapQuote({
    input: opts.input,
    output: opts.output,
    amount: opts.amount,
    platformFeeLamports: SWAP_PLATFORM_FEE_LAMPORTS,
    royaltiesBps: opts.royaltiesBps,
    slippageBps: opts.slippageBps,
  });

  if (
    plan.royaltySide &&
    BigInt(plan.royaltyAmount) > BigInt(0) &&
    !plan.royaltyWallet
  ) {
    throw new Error("Project donation wallet is not configured yet");
  }

  // Re-bind quote amount to the post-royalty Jupiter input.
  const quoteForSwap = {
    ...plan.quote,
    inAmount: plan.jupiterInAmount,
  };

  const jup = await fetchJupiterSwapInstructions({
    quote: quoteForSwap,
    userPublicKey: opts.userPublicKey,
  });

  const ixs: TransactionInstruction[] = [];

  for (const raw of jup.computeBudgetInstructions ?? []) {
    ixs.push(ixFromJupiter(raw));
  }
  if (jup.tokenLedgerInstruction) {
    ixs.push(ixFromJupiter(jup.tokenLedgerInstruction));
  }

  // Sell-side royalty before the swap so only 97% of EMPIRE hits the DEX.
  if (
    plan.royaltySide === "input" &&
    plan.royaltyMint &&
    plan.royaltyWallet &&
    BigInt(plan.royaltyAmount) > BigInt(0)
  ) {
    ixs.push(
      ...empireRoyaltyTransferIxs({
        owner: user,
        mint: new PublicKey(plan.royaltyMint),
        royaltyWallet: new PublicKey(plan.royaltyWallet),
        amount: BigInt(plan.royaltyAmount),
      }),
    );
  }

  for (const raw of jup.setupInstructions ?? []) {
    ixs.push(ixFromJupiter(raw));
  }
  ixs.push(ixFromJupiter(jup.swapInstruction));
  if (jup.cleanupInstruction) {
    ixs.push(ixFromJupiter(jup.cleanupInstruction));
  }

  // Buy-side royalty after the swap: 3% of received EMPIRE → project wallet.
  if (
    plan.royaltySide === "output" &&
    plan.royaltyMint &&
    plan.royaltyWallet &&
    BigInt(plan.royaltyAmount) > BigInt(0)
  ) {
    ixs.push(
      ...empireRoyaltyTransferIxs({
        owner: user,
        mint: new PublicKey(plan.royaltyMint),
        royaltyWallet: new PublicKey(plan.royaltyWallet),
        amount: BigInt(plan.royaltyAmount),
      }),
    );
  }

  // Same platform fee as ticket sales → setup vault.
  ixs.push(
    SystemProgram.transfer({
      fromPubkey: user,
      toPubkey: new PublicKey(SWAP_PLATFORM_FEE_WALLET),
      lamports: SWAP_PLATFORM_FEE_LAMPORTS,
    }),
  );

  const { blockhash } = await opts.connection.getLatestBlockhash("confirmed");
  const lookups = await loadLookupTables(
    opts.connection,
    jup.addressLookupTableAddresses ?? [],
  );

  const message = new TransactionMessage({
    payerKey: user,
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message(lookups);

  const tx = new VersionedTransaction(message);
  return {
    plan,
    transactionBase64: Buffer.from(tx.serialize()).toString("base64"),
  };
}
