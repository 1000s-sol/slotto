import {
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  PublicKey,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";

import { LOTTERY_TEAM_VAULT } from "@/lib/lottery/recipients";
import { withLotteryServerRpc } from "@/lib/lottery/server-rpc";
import type { SwapQuotePayload } from "@/lib/swap/swap-quote";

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
        throw new Error("Payment failed on-chain");
      }
      await new Promise((r) => setTimeout(r, 500 + i * 250));
    }
    throw new Error("Payment not found yet — wait a moment and retry");
  });
}

function solTransferToVault(
  tx: ParsedTransactionWithMeta,
  fromWallet: string,
  lamports: bigint,
): boolean {
  const vault = LOTTERY_TEAM_VAULT;
  const all = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((b) => b.instructions),
  ];
  for (const ix of all) {
    if (!("parsed" in ix) || !ix.parsed) continue;
    const parsed = ix.parsed as {
      type?: string;
      info?: {
        source?: string;
        destination?: string;
        lamports?: number | string;
      };
    };
    if (parsed.type !== "transfer" || !parsed.info) continue;
    const source = String(parsed.info.source ?? "");
    const destination = String(parsed.info.destination ?? "");
    const paid = BigInt(parsed.info.lamports ?? 0);
    if (source === fromWallet && destination === vault && paid === lamports) {
      return true;
    }
  }

  // Fallback: balance deltas (fee payer also pays tx fee).
  const keys = tx.transaction.message.accountKeys.map(accountKeyToBase58);
  const vaultIdx = keys.indexOf(vault);
  const buyerIdx = keys.indexOf(fromWallet);
  if (vaultIdx < 0 || buyerIdx < 0) return false;
  const pre = tx.meta?.preBalances ?? [];
  const post = tx.meta?.postBalances ?? [];
  if (pre[vaultIdx] == null || post[vaultIdx] == null) return false;
  const vaultDelta = BigInt(post[vaultIdx]!) - BigInt(pre[vaultIdx]!);
  return vaultDelta === lamports;
}

function splTransferToVaultAta(
  tx: ParsedTransactionWithMeta,
  opts: {
    fromWallet: string;
    mint: string;
    amount: bigint;
    vaultAta: string;
  },
): boolean {
  const all = [
    ...tx.transaction.message.instructions,
    ...(tx.meta?.innerInstructions ?? []).flatMap((b) => b.instructions),
  ];
  for (const ix of all) {
    if (!("parsed" in ix) || !ix.parsed) continue;
    const parsed = ix.parsed as {
      type?: string;
      info?: {
        source?: string;
        destination?: string;
        authority?: string;
        mint?: string;
        amount?: string;
        tokenAmount?: { amount?: string };
      };
    };
    if (
      parsed.type !== "transfer" &&
      parsed.type !== "transferChecked"
    ) {
      continue;
    }
    if (!parsed.info) continue;
    const dest = String(parsed.info.destination ?? "");
    const authority = String(parsed.info.authority ?? "");
    const mint = String(parsed.info.mint ?? "");
    const amountRaw =
      parsed.info.tokenAmount?.amount ?? parsed.info.amount ?? "0";
    let amount: bigint;
    try {
      amount = BigInt(amountRaw);
    } catch {
      continue;
    }
    if (dest !== opts.vaultAta) continue;
    if (authority && authority !== opts.fromWallet) continue;
    if (mint && mint !== opts.mint) continue;
    if (amount === opts.amount) return true;
  }
  return false;
}

/** Confirm the user's deposit matches the locked swap quote. */
export async function verifySwapPayment(opts: {
  signature: string;
  quote: SwapQuotePayload;
}): Promise<void> {
  const quote = opts.quote;
  const fromWallet = quote.user;
  const payLamports = BigInt(quote.payLamports);
  if (payLamports <= BigInt(0)) {
    throw new Error("Invalid locked payment amount");
  }

  const tx = await getParsedTransactionWhenReady(opts.signature);
  if (!tx.meta || tx.meta.err) {
    throw new Error("Payment not found or failed on-chain");
  }

  const feePayer = accountKeyToBase58(tx.transaction.message.accountKeys[0]);
  if (feePayer !== fromWallet) {
    throw new Error("Payment must be signed by your connected wallet");
  }

  if (!solTransferToVault(tx, fromWallet, payLamports)) {
    throw new Error(
      "Could not verify SOL fee/deposit to the team vault. Send the exact quoted amount.",
    );
  }

  if (quote.payKind === "spl") {
    const raw = quote.payTokenRaw;
    if (!raw) throw new Error("Locked quote missing SPL amount");
    const amount = BigInt(raw);
    if (amount <= BigInt(0)) throw new Error("Invalid SPL deposit amount");

    const mint = new PublicKey(quote.inputMint);
    const vault = new PublicKey(LOTTERY_TEAM_VAULT);

    // Try both token programs for ATA derivation.
    const atas = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((program) =>
      getAssociatedTokenAddressSync(mint, vault, false, program).toBase58(),
    );

    const ok = atas.some((vaultAta) =>
      splTransferToVaultAta(tx, {
        fromWallet,
        mint: quote.inputMint,
        amount,
        vaultAta,
      }),
    );
    if (!ok) {
      throw new Error(
        "Could not verify SPL deposit to the team vault. Send the exact quoted token amount.",
      );
    }
  }
}
