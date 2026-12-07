import { Timestamp, collection, doc, getDocs, getDocsFromServer, increment, limit, orderBy, query, runTransaction, startAfter, where, type DocumentSnapshot, type Firestore, type QuerySnapshot, type Transaction as FirestoreTransaction } from "firebase/firestore";
import { transactionStatus } from "../business/transactionLifecycle";
import { collections } from "../firebase/collections";
import { firestore } from "../firebase/config";
import { listPurchasesInPeriod } from "../features/cards/services/cardsQueriesService";
import type { MonthlySummary } from "../types/monthlySummary";
import type { Transaction } from "../types/transaction";
import { monthKey, saoPauloMonthRange, toSaoPauloDateKey } from "../utils/date";
import { createConverter } from "./firestoreConverters";

const monthlySummaryConverter = createConverter<MonthlySummary>();
const transactionConverter = createConverter<Transaction>();

export function monthlySummaryId(userId: string, key: string) {
  return `${userId}_${key}`;
}

type SummaryMovement = Pick<Transaction, "amountInCents" | "categoryId" | "date" | "type" | "effectiveDate">;

export function monthlySummaryDelta(transaction: SummaryMovement, multiplier = 1) {
  const incomeInCents = transaction.type === "INCOME" ? transaction.amountInCents * multiplier : 0;
  const expenseInCents = transaction.type === "EXPENSE" ? transaction.amountInCents * multiplier : 0;
  const categoryId = transaction.type === "EXPENSE" ? transaction.categoryId : undefined;
  return {
    monthKey: transaction.effectiveDate ? toSaoPauloDateKey(transaction.effectiveDate).slice(0, 7) : monthKey(transaction.date),
    incomeInCents,
    expenseInCents,
    transactionCount: multiplier,
    categorySpending: categoryId ? { [categoryId]: expenseInCents } : {},
  };
}

export function applyMonthlySummaryDelta(dbTransaction: FirestoreTransaction, userId: string, transaction: SummaryMovement, multiplier = 1) {
  const delta = monthlySummaryDelta(transaction, multiplier);
  const summaryRef = doc(firestore, collections.monthlySummaries, monthlySummaryId(userId, delta.monthKey));
  dbTransaction.set(summaryRef, {
    userId,
    monthKey: delta.monthKey,
    incomeInCents: increment(delta.incomeInCents),
    expenseInCents: increment(delta.expenseInCents),
    transactionCount: increment(delta.transactionCount),
    categorySpending: Object.fromEntries(
      Object.entries(delta.categorySpending).map(([categoryId, value]) => [categoryId, increment(value)]),
    ),
    updatedAt: Timestamp.now(),
    createdAt: Timestamp.now(),
  }, { merge: true });
}

export async function readMonthlySummaryAdjustments(
  dbTransaction: FirestoreTransaction,
  db: Firestore,
  userId: string,
  previous?: Transaction,
  next?: SummaryMovement,
  ensureSummaryVersion = false,
) {
  const reverse = previous && monthlySummaryDelta(previous, -1);
  const apply = next && monthlySummaryDelta(next);
  const keys = new Set([reverse?.monthKey, apply?.monthKey].filter((key): key is string => key !== undefined));
  return Promise.all([...keys].map(async (key) => {
    const ref = doc(db, collections.monthlySummaries, monthlySummaryId(userId, key));
    const current = (await dbTransaction.get(ref.withConverter(monthlySummaryConverter))).data();
    const now = Timestamp.now();
    const totals = {
      incomeInCents: current?.incomeInCents ?? 0,
      expenseInCents: current?.expenseInCents ?? 0,
      transactionCount: current?.transactionCount ?? 0,
      categorySpending: { ...current?.categorySpending },
    };
    // Registros anteriores aos resumos podem já ter alterado apenas o saldo.
    const recorded = current && reverse && current.transactionCount > 0
      && totals.incomeInCents + reverse.incomeInCents >= 0 && totals.expenseInCents + reverse.expenseInCents >= 0;
    const deltas = [recorded ? reverse : undefined, apply].filter((delta): delta is ReturnType<typeof monthlySummaryDelta> => delta?.monthKey === key);
    // Uma revisão invalida reconstruções concorrentes mesmo se o legado só tiver afetado o saldo.
    if (deltas.length === 0 && !ensureSummaryVersion) return null;
    for (const delta of deltas) {
      totals.incomeInCents += delta.incomeInCents;
      totals.expenseInCents += delta.expenseInCents;
      totals.transactionCount += delta.transactionCount;
      for (const [category, amount] of Object.entries(delta.categorySpending)) {
        totals.categorySpending[category] = Math.max(0, (totals.categorySpending[category] ?? 0) + amount);
      }
    }
    return {
      ref,
      data: { ...totals, userId, monthKey: key, createdAt: current ? Timestamp.fromDate(current.createdAt) : now, updatedAt: now },
    };
  }));
}

export async function listMonthlySummaries(userId: string, startMonthKey: string, endMonthKey: string) {
  const snapshot = await getDocs(
    query(
      collection(firestore, collections.monthlySummaries).withConverter(monthlySummaryConverter),
      where("userId", "==", userId),
      where("monthKey", ">=", startMonthKey),
      where("monthKey", "<=", endMonthKey),
    ),
  );
  return snapshot.docs.map((item) => item.data()).sort((left, right) => left.monthKey.localeCompare(right.monthKey));
}

export async function rebuildMonthlySummaries(userId: string, startDate: Date, endDate: Date) {
  if (endDate < startDate) return 0;
  const [year, month] = toSaoPauloDateKey(startDate).split("-").map(Number);
  let range = saoPauloMonthRange(year, month - 1);
  let updated = 0;
  while (range.startDate <= endDate) {
    const { startDate: monthStart, endDate: monthEnd } = range;
    const key = toSaoPauloDateKey(monthStart).slice(0, 7);
    const ref = doc(firestore, collections.monthlySummaries, monthlySummaryId(userId, key));
    const rebuilt = await runTransaction(firestore, async (transaction) => {
      // Se houver uma baixa concorrente, a versão do resumo muda e o Firestore refaz a leitura.
      const current = (await transaction.get(ref)).data();
      const [movements, purchases] = await Promise.all([
        listAllTransactionsForSummary(userId, monthStart, monthEnd),
        listPurchasesInPeriod(userId, monthStart, monthEnd, "server"),
      ]);
      const settled = movements.filter((item) => transactionStatus(item) === "SETTLED");
      const entries = [
        ...settled,
        ...purchases.map((purchase) => ({ ...purchase, type: "EXPENSE" as const, date: purchase.purchaseDate })),
      ];
      if (!current && entries.length === 0) return false;
      const totals = { incomeInCents: 0, expenseInCents: 0, transactionCount: entries.length, categorySpending: {} as Record<string, number> };
      for (const entry of entries) {
        const delta = monthlySummaryDelta(entry);
        totals.incomeInCents += delta.incomeInCents;
        totals.expenseInCents += delta.expenseInCents;
        for (const [category, amount] of Object.entries(delta.categorySpending)) {
          totals.categorySpending[category] = (totals.categorySpending[category] ?? 0) + amount;
        }
      }
      const now = Timestamp.now();
      transaction.set(ref, { ...totals, userId, monthKey: key, createdAt: current?.createdAt ?? now, updatedAt: now });
      return true;
    });
    if (rebuilt) updated += 1;
    const [nextYear, nextMonth] = toSaoPauloDateKey(new Date(monthEnd.getTime() + 1)).split("-").map(Number);
    range = saoPauloMonthRange(nextYear, nextMonth - 1);
  }
  return updated;
}

async function listAllTransactionsForSummary(userId: string, startDate: Date, endDate: Date) {
  const transactions: Transaction[] = [];
  let cursor: DocumentSnapshot | null = null;
  let hasMore = true;
  while (hasMore) {
    const snapshot: QuerySnapshot<Transaction> = await getDocsFromServer(query(
      collection(firestore, collections.transactions).withConverter(transactionConverter),
      where("userId", "==", userId),
      where("date", ">=", Timestamp.fromDate(startDate)),
      where("date", "<=", Timestamp.fromDate(endDate)),
      orderBy("date", "desc"),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(500),
    ));
    transactions.push(...snapshot.docs.map((item: DocumentSnapshot<Transaction>) => item.data() as Transaction));
    cursor = snapshot.docs.at(-1) ?? null;
    hasMore = snapshot.docs.length === 500;
  }
  return transactions;
}
