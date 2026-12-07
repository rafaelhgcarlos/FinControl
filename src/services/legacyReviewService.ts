import { Timestamp, collection, doc, documentId, getDocsFromServer, orderBy, query, runTransaction, where } from "firebase/firestore";
import { collections } from "../firebase/collections";
import { firestore } from "../firebase/config";
import type { Account } from "../types/account";
import type { Transaction } from "../types/transaction";
import { saoPauloMonthRange, toSaoPauloDateKey } from "../utils/date";
import { createConverter } from "./firestoreConverters";
import { monthlySummaryDelta, rebuildMonthlySummaries } from "./monthlySummariesService";
import { applyTransactionEffects, reverseBalanceDeltas } from "./transactionsService";

const transactionConverter = createConverter<Transaction>();
const accountConverter = createConverter<Account>();

export async function loadLegacyReview(userId: string, today = new Date()) {
  const cutoff = toSaoPauloDateKey(today);
  const [transactions, accounts] = await Promise.all([
    getDocsFromServer(query(
      collection(firestore, collections.transactions).withConverter(transactionConverter),
      where("userId", "==", userId),
      where("date", ">", Timestamp.fromDate(new Date(`${cutoff}T23:59:59.999-03:00`))),
      orderBy("date", "desc"),
    )),
    getDocsFromServer(query(
      collection(firestore, collections.accounts).withConverter(accountConverter),
      where("userId", "==", userId),
    )),
  ]);
  return {
    candidates: transactions.docs.map((item) => item.data())
      .filter((item) => item.status === undefined && toSaoPauloDateKey(item.date) > cutoff)
      .reverse(),
    accounts: accounts.docs.map((item) => item.data()).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  };
}

export type LegacyReview = ReturnType<typeof prepareLegacyReview>;

export function previewLegacyReview(
  { candidates, accounts }: Awaited<ReturnType<typeof loadLegacyReview>>,
  selected: ReadonlySet<string>,
) {
  const groups = new Map(accounts.map((account) => [account.id, {
    account,
    projectedBalance: account.currentBalanceInCents,
    items: [] as { candidate: Transaction; deltaInCents: number }[],
  }]));
  for (const candidate of candidates) {
    for (const { accountId, deltaInCents } of reverseBalanceDeltas(candidate)) {
      const group = groups.get(accountId);
      if (!group) continue;
      group.items.push({ candidate, deltaInCents });
      if (selected.has(candidate.id)) group.projectedBalance += deltaInCents;
    }
  }
  return [...groups.values()].filter((group) => group.items.length > 0);
}

export function prepareLegacyReview(
  preview: ReturnType<typeof previewLegacyReview>,
  selected: ReadonlySet<string>,
) {
  const candidates = new Map(preview.flatMap(({ items }) => items.map(({ candidate }) => [candidate.id, candidate] as const)));
  return {
    accounts: preview.map(({ account }) => ({ id: account.id, name: account.name, before: account.currentBalanceInCents })),
    changes: [...candidates.values()].filter((item) => selected.has(item.id)).map((item) => ({
      id: item.id,
      date: item.date.getTime(),
      updatedAt: item.updatedAt.getTime(),
      months: [monthlySummaryDelta(item).monthKey, toSaoPauloDateKey(item.date).slice(0, 7)],
    })),
  };
}

export async function confirmLegacyReview(userId: string, review: LegacyReview) {
  const conflicts: string[] = [];
  const months = new Set<string>();
  for (const change of review.changes) {
    const ref = doc(firestore, collections.transactions, change.id).withConverter(transactionConverter);
    const result = await runTransaction(firestore, async (transaction) => {
      const snapshot = await transaction.get(ref);
      const previous = snapshot.data();
      if (!previous || previous.userId !== userId || previous.date.getTime() !== change.date) return false;
      if (previous.status === "PLANNED") return true;
      if (previous.status !== undefined || previous.updatedAt.getTime() !== change.updatedAt) return false;
      await applyTransactionEffects(transaction, firestore, userId, previous, { ...previous, status: "PLANNED" }, true);
      transaction.update(ref, {
        status: "PLANNED",
        plannedDate: snapshot.get("date"),
        effectiveDate: null,
        updatedAt: Timestamp.now(),
      });
      return true;
    });
    // Rebuild even after an earlier attempt committed but lost its response.
    for (const month of change.months) months.add(month);
    if (!result) conflicts.push(change.id);
  }

  for (const month of months) {
    const [year, monthNumber] = month.split("-").map(Number);
    const { startDate } = saoPauloMonthRange(year, monthNumber - 1);
    await rebuildMonthlySummaries(userId, startDate, startDate);
  }

  const accounts = await Promise.all(review.accounts.map(async (account) => {
    const current = (await getDocsFromServer(query(
      collection(firestore, collections.accounts).withConverter(accountConverter),
      where("userId", "==", userId),
      where(documentId(), "==", account.id),
    ))).docs[0]?.data();
    return { ...account, after: current?.currentBalanceInCents };
  }));
  return { accounts, conflicts };
}
