import type { ParsedTransactionWithMeta } from "@solana/web3.js";

import { LOTTERY_TEAM_VAULT } from "./recipients";
import { withLotteryServerRpc } from "./server-rpc";

function accountKeyToBase58(key: unknown): string {
  if (typeof key === "string") return key;
  if (key && typeof key === "object") {
    const record = key as { pubkey?: unknown; toBase58?: () => string };
    if (typeof record.toBase58 === "function") return record.toBase58();
    const pubkey = record.pubkey;
    if (typeof pubkey === "string") return pubkey;
    if (
      pubkey &&
      typeof pubkey === "object" &&
      typeof (pubkey as { toBase58?: () => string }).toBase58 === "function"
    ) {
      return (pubkey as { toBase58: () => string }).toBase58();
    }
  }
  return String(key);
}

async function getParsedTransactionWhenReady(
  signature: string,
): Promise<ParsedTransactionWithMeta> {
  return withLotteryServerRpc(async (connection) => {
    for (let i = 0; i < 12; i++) {
      const tx = await connection.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
      if (tx?.meta && !tx.meta.err) return tx;
      if (tx?.meta?.err) {
        throw new Error("SOL payment failed on-chain");
      }
      await new Promise((r) => setTimeout(r, 500 + i * 250));
    }
    throw new Error("SOL payment not found yet — wait a moment and retry");
  });
}

function instructionPaysVault(params: {
  tx: ParsedTransactionWithMeta;
  fromWallet: string;
  lamports: bigint;
}): boolean {
  const vault = LOTTERY_TEAM_VAULT;
  const all = [
    ...params.tx.transaction.message.instructions,
    ...(params.tx.meta?.innerInstructions ?? []).flatMap((b) => b.instructions),
  ];

  for (const ix of all) {
    if (!("parsed" in ix) || !ix.parsed) continue;
    const parsed = ix.parsed as {
      type?: string;
      info?: { source?: string; destination?: string; lamports?: number | string };
    };
    if (parsed.type !== "transfer" || !parsed.info) continue;
    const source = String(parsed.info.source ?? "");
    const destination = String(parsed.info.destination ?? "");
    const lamports = BigInt(parsed.info.lamports ?? 0);
    if (
      source === params.fromWallet &&
      destination === vault &&
      lamports === params.lamports
    ) {
      return true;
    }
  }
  return false;
}

function balanceDeltaPaysVault(params: {
  tx: ParsedTransactionWithMeta;
  fromWallet: string;
  lamports: bigint;
}): boolean {
  const keys = params.tx.transaction.message.accountKeys.map(accountKeyToBase58);
  const vaultIdx = keys.indexOf(LOTTERY_TEAM_VAULT);
  const buyerIdx = keys.indexOf(params.fromWallet);
  if (vaultIdx < 0 || buyerIdx < 0) return false;
  const pre = params.tx.meta?.preBalances ?? [];
  const post = params.tx.meta?.postBalances ?? [];
  if (!pre[vaultIdx] || !post[vaultIdx] || pre[buyerIdx] == null || post[buyerIdx] == null) {
    return false;
  }
  const vaultDelta = BigInt(post[vaultIdx]) - BigInt(pre[vaultIdx]);
  // Buyer also pays fees, so debit can exceed lamports.
  const buyerDelta = BigInt(post[buyerIdx]) - BigInt(pre[buyerIdx]);
  return vaultDelta === params.lamports && buyerDelta <= -params.lamports;
}

/** Confirm founder paid exact quote lamports to the team vault. */
export async function verifyBuybackSolPayment(opts: {
  signature: string;
  fromWallet: string;
  lamports: bigint;
}): Promise<void> {
  if (opts.lamports <= BigInt(0)) {
    throw new Error("Invalid buyback SOL amount");
  }

  const tx = await getParsedTransactionWhenReady(opts.signature);
  if (!tx.meta || tx.meta.err) {
    throw new Error("SOL payment not found or failed on-chain");
  }

  const feePayer = accountKeyToBase58(tx.transaction.message.accountKeys[0]);
  if (feePayer !== opts.fromWallet) {
    throw new Error("SOL payment must be signed by your connected wallet");
  }

  if (
    instructionPaysVault({
      tx,
      fromWallet: opts.fromWallet,
      lamports: opts.lamports,
    })
  ) {
    return;
  }

  if (
    balanceDeltaPaysVault({
      tx,
      fromWallet: opts.fromWallet,
      lamports: opts.lamports,
    })
  ) {
    return;
  }

  throw new Error(
    "Could not verify SOL payment to the team vault. Send the exact quoted amount.",
  );
}
