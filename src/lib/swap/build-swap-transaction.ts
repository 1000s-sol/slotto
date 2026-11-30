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
  fetchUltraSwapOrder,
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

function royaltyIxsForPlan(
  user: PublicKey,
  plan: SwapFeePlan,
  side: "input" | "output",
): TransactionInstruction[] {
  if (
    plan.royaltySide !== side ||
    !plan.royaltyMint ||
    !plan.royaltyWallet ||
    BigInt(plan.royaltyAmount) <= BigInt(0)
  ) {
    return [];
  }
  return empireRoyaltyTransferIxs({
    owner: user,
    mint: new PublicKey(plan.royaltyMint),
    royaltyWallet: new PublicKey(plan.royaltyWallet),
    amount: BigInt(plan.royaltyAmount),
  });
}

export type BuiltSwapTx = {
  plan: SwapFeePlan;
  transactionBase64: string;
};

async function buildMetisSwapTx(opts: {
  connection: Connection;
  user: PublicKey;
  userPublicKey: string;
  plan: SwapFeePlan;
  slippageBps?: number;
}): Promise<string> {
  const quoteForSwap = {
    ...opts.plan.quote,
    inAmount: opts.plan.jupiterInAmount,
  };

  const jup = await fetchJupiterSwapInstructions({
    quote: quoteForSwap,
    userPublicKey: opts.userPublicKey,
    slippageBps: opts.slippageBps,
  });

  const ixs: TransactionInstruction[] = [];

  for (const raw of jup.computeBudgetInstructions ?? []) {
    ixs.push(ixFromJupiter(raw));
  }
  if (jup.tokenLedgerInstruction) {
    ixs.push(ixFromJupiter(jup.tokenLedgerInstruction));
  }

  ixs.push(...royaltyIxsForPlan(opts.user, opts.plan, "input"));

  for (const raw of jup.setupInstructions ?? []) {
    ixs.push(ixFromJupiter(raw));
  }
  ixs.push(ixFromJupiter(jup.swapInstruction));
  if (jup.cleanupInstruction) {
    ixs.push(ixFromJupiter(jup.cleanupInstruction));
  }

  ixs.push(...royaltyIxsForPlan(opts.user, opts.plan, "output"));

  ixs.push(
    SystemProgram.transfer({
      fromPubkey: opts.user,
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
    payerKey: opts.user,
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message(lookups);

  return Buffer.from(new VersionedTransaction(message).serialize()).toString(
    "base64",
  );
}

/**
 * Aggregator-only routes (OKX / Dflow / JupiterZ) come back as an assembled tx.
 * Decompile, inject royalty + platform fee, recompile for the user to sign.
 */
async function buildUltraSwapTx(opts: {
  connection: Connection;
  user: PublicKey;
  userPublicKey: string;
  input: SwapToken;
  output: SwapToken;
  plan: SwapFeePlan;
  slippageBps?: number;
}): Promise<string> {
  const ultra = await fetchUltraSwapOrder({
    inputMint: opts.input.mint,
    outputMint: opts.output.mint,
    amount: BigInt(opts.plan.jupiterInAmount),
    taker: opts.userPublicKey,
    slippageBps: opts.slippageBps,
  });

  const vtx = VersionedTransaction.deserialize(
    Buffer.from(ultra.transactionBase64, "base64"),
  );
  const lookupKeys = vtx.message.addressTableLookups.map((l) =>
    l.accountKey.toBase58(),
  );
  const lookups = await loadLookupTables(opts.connection, lookupKeys);
  const decompiled = TransactionMessage.decompile(vtx.message, {
    addressLookupTableAccounts: lookups,
  });

  const ixs: TransactionInstruction[] = [
    ...royaltyIxsForPlan(opts.user, opts.plan, "input"),
    ...decompiled.instructions,
    ...royaltyIxsForPlan(opts.user, opts.plan, "output"),
    SystemProgram.transfer({
      fromPubkey: opts.user,
      toPubkey: new PublicKey(SWAP_PLATFORM_FEE_WALLET),
      lamports: SWAP_PLATFORM_FEE_LAMPORTS,
    }),
  ];

  const { blockhash } = await opts.connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: opts.user,
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message(lookups);

  return Buffer.from(new VersionedTransaction(message).serialize()).toString(
    "base64",
  );
}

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

  let transactionBase64: string;
  if (plan.router === "ultra") {
    transactionBase64 = await buildUltraSwapTx({
      connection: opts.connection,
      user,
      userPublicKey: opts.userPublicKey,
      input: opts.input,
      output: opts.output,
      plan,
      slippageBps: opts.slippageBps,
    });
  } else {
    try {
      transactionBase64 = await buildMetisSwapTx({
        connection: opts.connection,
        user,
        userPublicKey: opts.userPublicKey,
        plan,
        slippageBps: opts.slippageBps,
      });
    } catch {
      // Quote said Metis, but /build failed — try assembled aggregator tx.
      transactionBase64 = await buildUltraSwapTx({
        connection: opts.connection,
        user,
        userPublicKey: opts.userPublicKey,
        input: opts.input,
        output: opts.output,
        plan,
        slippageBps: opts.slippageBps,
      });
    }
  }

  return { plan, transactionBase64 };
}
