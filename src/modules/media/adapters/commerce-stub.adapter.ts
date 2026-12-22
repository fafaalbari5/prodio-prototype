import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AssetCategory, ContractState } from "@/modules/media/types";

const STORE_FILE = path.join(os.tmpdir(), "proddioo-modul1-store.json");

function createDefaultContract(contractId: string, category: AssetCategory = "IMAGE"): ContractState {
  return {
    id: contractId,
    title: "Proyek Produksi Kreatif (Modul 1)",
    clientName: "PT Klien Kreatif",
    category,
    status: "IN_PRODUCTION",
    remainingQuota: 3,
    currentRoundNumber: 1,
    changeOrderPending: false,
    changeOrderAmount: 500_000,
    finalInvoicePaid: false,
    zipArchiveKey: null,
    zipArchiveSha256: null,
    integrityVerifiedAt: null,
    activeVersionId: null,
    versions: [],
    rounds: [{ roundNumber: 1, status: "OPEN", isPaidAddOn: false, submittedAt: null }],
    comments: [],
  };
}

async function readStore(): Promise<Record<string, ContractState>> {
  try {
    const raw = await readFile(STORE_FILE, "utf8");
    return JSON.parse(raw) as Record<string, ContractState>;
  } catch {
    return {};
  }
}

async function writeStore(store: Record<string, ContractState>): Promise<void> {
  await writeFile(STORE_FILE, JSON.stringify(store, null, 2), "utf8");
}

export async function getOrCreateContract(contractId: string): Promise<ContractState> {
  const store = await readStore();
  if (!store[contractId]) {
    store[contractId] = createDefaultContract(contractId);
    await writeStore(store);
  }
  return store[contractId];
}

export async function updateContract(
  contractId: string,
  mutator: (contract: ContractState) => ContractState | void
): Promise<ContractState> {
  const store = await readStore();
  const current = store[contractId] ?? createDefaultContract(contractId);
  const next = mutator(current) ?? current;
  store[contractId] = next;
  await writeStore(store);
  return next;
}

export async function resetContractStore(
  contractId: string,
  category: AssetCategory
): Promise<ContractState> {
  const store = await readStore();
  store[contractId] = createDefaultContract(contractId, category);
  await writeStore(store);
  return store[contractId];
}

export async function mutateAllContracts(
  mutator: (contracts: Record<string, ContractState>) => Promise<void> | void
): Promise<void> {
  const store = await readStore();
  await mutator(store);
  await writeStore(store);
}

/**
 * Seam ke Modul 2 (Commerce): nantinya diganti Prisma + Midtrans Service.
 */
export const CommerceSeam = {
  async deductQuotaOrTriggerChangeOrder(contractId: string): Promise<{
    outcome: "QUOTA_DEDUCTED" | "CHANGE_ORDER_REQUIRED";
    contract: ContractState;
  }> {
    let outcome: "QUOTA_DEDUCTED" | "CHANGE_ORDER_REQUIRED" = "QUOTA_DEDUCTED";
    const contract = await updateContract(contractId, (c) => {
      if (c.status !== "IN_REVIEW") {
        throw new Error("Revisi hanya dapat diajukan saat status IN_REVIEW.");
      }
      if (c.remainingQuota > 0) {
        c.remainingQuota -= 1;
        c.status = "REVISION_IN_PROGRESS";
        outcome = "QUOTA_DEDUCTED";
      } else {
        c.changeOrderPending = true;
        outcome = "CHANGE_ORDER_REQUIRED";
      }
    });
    return { outcome, contract };
  },

  async assertCanDownloadMaster(contractId: string): Promise<ContractState> {
    const contract = await getOrCreateContract(contractId);
    if (!contract.finalInvoicePaid || contract.status !== "COMPLETED") {
      throw new Error("FORBIDDEN_UNPAID: Pelunasan Midtrans belum PAID.");
    }
    if (!contract.zipArchiveKey) {
      throw new Error("ARCHIVE_NOT_READY: Paket ZIP belum tersedia.");
    }
    return contract;
  },
};

