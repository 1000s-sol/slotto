import {
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";

import { LOTTERY_TEAM_VAULT } from "./recipients";

const COMPUTE_BUDGET_PROGRAM_ID = new PublicKey(
  "ComputeBudget111111111111111111111111111111",
);
const LIGHTHOUSE_PROGRAM_ID = new PublicKey(
  "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95",
);

export type BuybackSolRelayValidation =
  | { ok: true }
  | { ok: false; error: string };

function allowedProgram(id: string): boolean {
  return (
    id === SystemProgram.programId.toBase58() ||
    id === COMPUTE_BUDGET_PROGRAM_ID.toBase58() ||
    id === LIGHTHOUSE_PROGRAM_ID.toBase58()
  );
}

function validateLegacy(raw: Buffer): BuybackSolRelayValidation {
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
    if (!ix.programId.equals(SystemProgram.programId)) continue;
    // System transfer: keys[0]=from, keys[1]=to
    const to = ix.keys[1]?.pubkey?.toBase58?.();
    if (to === LOTTERY_TEAM_VAULT && ix.data.length >= 12) {
      // instruction index 2 = transfer
      const op = ix.data.readUInt32LE(0);
      if (op === 2) paysVault = true;
    }
  }

  if (!paysVault) {
    return {
      ok: false,
      error: "Transaction must transfer SOL to the team vault",
    };
  }
  return { ok: true };
}

function validateVersioned(raw: Buffer): BuybackSolRelayValidation {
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
    if (!program.equals(SystemProgram.programId)) continue;
    const toIdx = ix.accountKeyIndexes[1];
    const to = toIdx != null ? keys.get(toIdx)?.toBase58() : null;
    const data = Buffer.from(ix.data);
    if (to === LOTTERY_TEAM_VAULT && data.length >= 12) {
      const op = data.readUInt32LE(0);
      if (op === 2) paysVault = true;
    }
  }

  if (!paysVault) {
    return {
      ok: false,
      error: "Transaction must transfer SOL to the team vault",
    };
  }
  return { ok: true };
}

/** Strict relay: SystemProgram SOL transfer to LOTTERY_TEAM_VAULT only. */
export function validateBuybackSolRelayTransaction(
  raw: Buffer,
): BuybackSolRelayValidation {
  if (raw.length < 64 || raw.length > 1644) {
    return { ok: false, error: "Invalid transaction size" };
  }
  const legacy = validateLegacy(raw);
  if (legacy.ok || !legacy.error.includes("Could not decode")) {
    // If legacy decoded (ok or semantic fail), use that.
    try {
      Transaction.from(raw);
      return legacy;
    } catch {
      /* fall through to versioned */
    }
  }
  return validateVersioned(raw);
}
