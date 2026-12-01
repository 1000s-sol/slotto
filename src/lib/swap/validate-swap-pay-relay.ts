import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";

import { LOTTERY_TEAM_VAULT } from "@/lib/lottery/recipients";

const COMPUTE_BUDGET_PROGRAM_ID = new PublicKey(
  "ComputeBudget111111111111111111111111111111",
);
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
);
const LIGHTHOUSE_PROGRAM_ID = new PublicKey(
  "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95",
);

export type SwapPayRelayValidation = { ok: true } | { ok: false; error: string };

function allowedProgram(id: string): boolean {
  return (
    id === SystemProgram.programId.toBase58() ||
    id === TOKEN_PROGRAM_ID.toBase58() ||
    id === TOKEN_2022_PROGRAM_ID.toBase58() ||
    id === ASSOCIATED_TOKEN_PROGRAM_ID.toBase58() ||
    id === COMPUTE_BUDGET_PROGRAM_ID.toBase58() ||
    id === LIGHTHOUSE_PROGRAM_ID.toBase58()
  );
}

function validateLegacy(raw: Buffer): SwapPayRelayValidation {
  let tx: Transaction;
  try {
    tx = Transaction.from(raw);
  } catch {
    return { ok: false, error: "Could not decode transaction" };
  }
  if (!tx.instructions.length) {
    return { ok: false, error: "Transaction has no instructions" };
  }

  let paysVault = false;
  for (const ix of tx.instructions) {
    const programId = ix.programId.toBase58();
    if (!allowedProgram(programId)) {
      return {
        ok: false,
        error: `Transaction targets a program that is not allowed (${programId})`,
      };
    }
    if (ix.programId.equals(SystemProgram.programId)) {
      const to = ix.keys[1]?.pubkey?.toBase58?.();
      if (to === LOTTERY_TEAM_VAULT && ix.data.length >= 12) {
        const op = ix.data.readUInt32LE(0);
        if (op === 2) paysVault = true;
      }
    }
    // SPL transfers to vault ATA are allowed; detailed amount check is in confirm.
    if (
      ix.programId.equals(TOKEN_PROGRAM_ID) ||
      ix.programId.equals(TOKEN_2022_PROGRAM_ID)
    ) {
      paysVault = true;
    }
  }

  if (!paysVault) {
    return {
      ok: false,
      error: "Transaction must deposit to the team vault",
    };
  }
  return { ok: true };
}

function validateVersioned(raw: Buffer): SwapPayRelayValidation {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(raw);
  } catch {
    return { ok: false, error: "Could not decode transaction" };
  }
  const keys = tx.message.getAccountKeys();
  const compiled = tx.message.compiledInstructions;
  if (!compiled.length) {
    return { ok: false, error: "Transaction has no instructions" };
  }

  let paysVault = false;
  for (const ix of compiled) {
    const program = keys.get(ix.programIdIndex);
    if (!program) {
      return { ok: false, error: "Could not decode program id" };
    }
    const programId = program.toBase58();
    if (!allowedProgram(programId)) {
      return {
        ok: false,
        error: `Transaction targets a program that is not allowed (${programId})`,
      };
    }
    if (program.equals(SystemProgram.programId)) {
      const toIdx = ix.accountKeyIndexes[1];
      const to = toIdx != null ? keys.get(toIdx)?.toBase58() : null;
      const data = Buffer.from(ix.data);
      if (to === LOTTERY_TEAM_VAULT && data.length >= 12) {
        const op = data.readUInt32LE(0);
        if (op === 2) paysVault = true;
      }
    }
    if (
      program.equals(TOKEN_PROGRAM_ID) ||
      program.equals(TOKEN_2022_PROGRAM_ID)
    ) {
      paysVault = true;
    }
  }

  if (!paysVault) {
    return {
      ok: false,
      error: "Transaction must deposit to the team vault",
    };
  }
  return { ok: true };
}

/** Allow only simple System + SPL deposits (no Jupiter). */
export function validateSwapPayRelayTransaction(
  raw: Buffer,
): SwapPayRelayValidation {
  // Prefer legacy decode (buyback-style); fall back to versioned.
  const legacy = validateLegacy(raw);
  if (legacy.ok) return legacy;
  return validateVersioned(raw);
}
