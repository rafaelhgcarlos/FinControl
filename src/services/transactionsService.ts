import {
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  startAfter,
  where,
  type DocumentSnapshot,
  type Firestore,
  type QueryConstraint,
} from "firebase/firestore";
import { collections } from "../firebase/collections";
import { transactionStatus } from "../business/transactionLifecycle";
import { firestore } from "../firebase/config";
import type { Account } from "../types/account";
import type { Category } from "../types/category";
import type { Transaction, TransactionFilters, TransactionStatus, TransactionType } from "../types/transaction";
import { toSaoPauloDateKey } from "../utils/date";
import { createConverter } from "./firestoreConverters";
import { readMonthlySummaryAdjustments } from "./monthlySummariesService";

const transactionConverter = createConverter<Transaction>();
const accountConverter = createConverter<Account>();

export type TransactionInput = {
  amountInCents: number;
  type: TransactionType;
  categoryId?: string;
  accountId: string;
  destinationAccountId?: string;
  date: Date;
  status?: Exclude<TransactionStatus, "CANCELED">;
  plannedDate?: Date;
  description?: string;
};

export type TransactionPage = {
  items: Transaction[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
};

export function buildRecentTransactionsQuery(db: Firestore, userId: string, pageSize = 25) {
  return query(
    collection(db, collections.transactions).withConverter(transactionConverter),
    where("userId", "==", userId),
    orderBy("date", "desc"),
    limit(pageSize),
  );
}

export async function listTransactionsPage(userId: string, filters: TransactionFilters, pageSize = 25, cursor?: DocumentSnapshot | null): Promise<TransactionPage> {
  const constraints: QueryConstraint[] = [where("userId", "==", userId)];
  if (filters.type && filters.type !== "ALL") constraints.push(where("type", "==", filters.type));
  if (filters.categoryId) constraints.push(where("categoryId", "==", filters.categoryId));
  if (filters.startDate) constraints.push(where("date", ">=", Timestamp.fromDate(filters.startDate)));
  if (filters.endDate) constraints.push(where("date", "<=", Timestamp.fromDate(filters.endDate)));
  constraints.push(orderBy("date", "desc"));
  const collectionRef = collection(firestore, collections.transactions).withConverter(transactionConverter);
  const requiresClientFiltering = hasClientSideFilters(filters);
  let pageCursor = cursor ?? null;
  let lastScannedDoc: DocumentSnapshot | null = cursor ?? null;
  let hasMore = false;
  const items: Transaction[] = [];

  // Firestore nao oferece busca parcial case-insensitive; filtros assim varrem paginas internas antes de expor a pagina ao usuario.
  do {
    const pageConstraints = [...constraints];
    if (pageCursor) pageConstraints.push(startAfter(pageCursor));
    const remaining = pageSize - items.length;
    pageConstraints.push(limit(remaining));

    const snapshot = await getDocs(query(collectionRef, ...pageConstraints));
    lastScannedDoc = snapshot.docs.at(-1) ?? lastScannedDoc;
    pageCursor = lastScannedDoc;
    items.push(...snapshot.docs.map((item) => item.data()).filter((item) => matchesClientSideFilters(item, filters)));
    hasMore = snapshot.docs.length === remaining;
  } while (requiresClientFiltering && items.length < pageSize && hasMore);

  return {
    items,
    lastDoc: lastScannedDoc,
    hasMore,
  };
}

export async function listOpenTransactions(userId: string, pageSize = 5) {
  const snapshot = await getDocs(query(
    collection(firestore, collections.transactions).withConverter(transactionConverter),
    where("userId", "==", userId),
    where("status", "==", "PLANNED"),
    orderBy("date", "asc"),
    limit(pageSize),
  ));
  return snapshot.docs.map((item) => item.data());
}

export function suggestedTransactionStatus(date: Date, today = new Date()) {
  return toSaoPauloDateKey(date) > toSaoPauloDateKey(today) ? "PLANNED" : "SETTLED";
}

export async function listSettledTransactionsInPeriod(userId: string, startDate: Date, endDate: Date) {
  const filters = { status: "SETTLED" as const, startDate, endDate };
  const transactions: Transaction[] = [];
  let cursor: DocumentSnapshot | null = null;
  let hasMore = true;
  while (hasMore) {
    const page = await listTransactionsPage(userId, filters, 250, cursor);
    transactions.push(...page.items);
    cursor = page.lastDoc;
    hasMore = page.hasMore;
  }
  return transactions;
}

export async function createTransaction(userId: string, input: TransactionInput, accounts: Account[], categories: Category[]) {
  validateTransactionInput(input, accounts, categories, userId);
  const now = Timestamp.now();
  const transactionRef = doc(collection(firestore, collections.transactions));
  const transaction = {
    ...input,
    status: input.status ?? suggestedTransactionStatus(input.date),
    plannedDate: input.plannedDate ?? input.date,
  };
  if (transaction.status === "SETTLED" && suggestedTransactionStatus(transaction.date) === "PLANNED") transaction.date = now.toDate();

  await runTransaction(firestore, async (dbTransaction) => {
    await applyTransactionEffects(dbTransaction, firestore, userId, undefined, transaction);
    dbTransaction.set(transactionRef, { ...toFirestorePayload(userId, transaction, now), createdAt: now });
  });
  return transactionRef.id;
}

export async function updateTransaction(transactionId: string, input: TransactionInput, accounts: Account[], categories: Category[], userId: string) {
  validateTransactionInput(input, accounts, categories, userId);
  const transactionRef = doc(firestore, collections.transactions, transactionId).withConverter(transactionConverter);

  await runTransaction(firestore, async (dbTransaction) => {
    const snapshot = await dbTransaction.get(transactionRef);
    if (!snapshot.exists()) throw new Error("Lancamento nao encontrado.");
    const previous = snapshot.data();
    const status = transactionStatus(previous);
    if (previous.userId !== userId || status === "CANCELED" || (input.status && input.status !== status)) {
      throw new Error("A situação deste lançamento mudou. Atualize o histórico e tente novamente.");
    }
    if (status === "SETTLED" && input.date.getTime() !== previous.date.getTime() && suggestedTransactionStatus(input.date) === "PLANNED") {
      throw new Error("Informe uma data de efetivação até hoje.");
    }
    const next = { ...input, status, plannedDate: status === "SETTLED" ? previous.plannedDate ?? previous.date : input.date };
    await applyTransactionEffects(dbTransaction, firestore, userId, previous, next);
    dbTransaction.update(transactionRef, toFirestorePayload(userId, next, Timestamp.now()));
  });
}

export async function deleteTransaction(transactionId: string) {
  const transactionRef = doc(firestore, collections.transactions, transactionId).withConverter(transactionConverter);

  await runTransaction(firestore, async (dbTransaction) => {
    const snapshot = await dbTransaction.get(transactionRef);
    if (!snapshot.exists()) return;
    const previous = snapshot.data();
    await applyTransactionEffects(dbTransaction, firestore, previous.userId, previous, undefined);
    if (previous.recurringTransactionId) {
      const next = { ...previous, status: "CANCELED" as const, date: previous.plannedDate ?? previous.date };
      dbTransaction.update(transactionRef, toFirestorePayload(previous.userId, next, Timestamp.now()));
    } else {
      dbTransaction.delete(transactionRef);
    }
  });
}

export async function changeTransactionStatus(
  userId: string,
  transactionId: string,
  action: "confirm" | "cancel" | "reverse",
  effectiveDate = new Date(),
  db = firestore,
) {
  const ref = doc(db, collections.transactions, transactionId).withConverter(transactionConverter);
  return runTransaction(db, async (dbTransaction) => {
    const previous = (await dbTransaction.get(ref)).data();
    if (!previous || previous.userId !== userId) throw new Error("Lançamento não encontrado.");
    const status = transactionStatus(previous);
    const expected = action === "reverse" ? "SETTLED" : "PLANNED";
    if (status !== expected) return false;
    const plannedDate = previous.plannedDate ?? previous.date;
    const next = {
      ...previous,
      status: action === "confirm" ? "SETTLED" : action === "cancel" ? "CANCELED" : "PLANNED",
      plannedDate,
      date: action === "confirm" ? effectiveDate : plannedDate,
    } as const;
    await applyTransactionEffects(dbTransaction, db, userId, previous, next);
    dbTransaction.update(ref, toFirestorePayload(userId, next, Timestamp.now()));
    return true;
  });
}

type TransactionValues = Omit<TransactionInput, "status"> & { status: TransactionStatus };

export function toFirestorePayload(userId: string, input: TransactionValues, now: Timestamp) {
  return {
    userId,
    amountInCents: input.amountInCents,
    type: input.type,
    categoryId: input.type === "TRANSFER" ? null : input.categoryId,
    accountId: input.accountId,
    destinationAccountId: input.type === "TRANSFER" ? input.destinationAccountId : null,
    date: Timestamp.fromDate(input.date),
    status: input.status,
    plannedDate: Timestamp.fromDate(input.plannedDate ?? input.date),
    effectiveDate: input.status === "SETTLED" ? Timestamp.fromDate(input.date) : null,
    description: input.description?.trim() || null,
    updatedAt: now,
  };
}

export async function applyTransactionEffects(
  dbTransaction: TransactionRunner,
  db: Firestore,
  userId: string,
  previous: Transaction | undefined,
  next: TransactionValues | undefined,
  ensureSummaryVersion = false,
) {
  const reverse = previous && transactionStatus(previous) === "SETTLED" ? previous : undefined;
  const apply = next?.status === "SETTLED" ? { ...next, effectiveDate: next.date } : undefined;
  const summaries = await readMonthlySummaryAdjustments(dbTransaction, db, userId, reverse, apply, ensureSummaryVersion);
  await applyBalanceDeltas(dbTransaction, db, [
    ...(reverse ? reverseBalanceDeltas(reverse) : []),
    ...(apply ? balanceDeltas(apply) : []),
  ]);
  for (const summary of summaries) {
    if (summary) dbTransaction.set(summary.ref, summary.data);
  }
}

function validateTransactionInput(input: TransactionInput, accounts: Account[], categories: Category[], userId: string) {
  if (!Number.isSafeInteger(input.amountInCents) || input.amountInCents <= 0) throw new Error("Informe um valor maior que zero.");
  if (Number.isNaN(input.date.getTime())) throw new Error("Informe uma data válida.");
  const origin = accounts.find((account) => account.id === input.accountId && account.userId === userId);
  if (!origin) throw new Error("Selecione uma conta.");
  if (origin.status === "ARCHIVED") throw new Error("Conta arquivada não recebe novos lançamentos.");

  if (input.type === "TRANSFER") {
    if (!input.destinationAccountId) throw new Error("Selecione a conta de destino.");
    if (input.destinationAccountId === input.accountId) throw new Error("Origem e destino precisam ser diferentes.");
    const destination = accounts.find((account) => account.id === input.destinationAccountId && account.userId === userId);
    if (!destination) throw new Error("Selecione uma conta de destino válida.");
    if (destination.status === "ARCHIVED") throw new Error("Conta arquivada não recebe novos lançamentos.");
    return;
  }

  const category = categories.find((item) => item.id === input.categoryId && item.userId === userId);
  if (!category || category.status === "ARCHIVED") throw new Error("Selecione uma categoria ativa.");
  if (input.type === "INCOME" && category.type !== "INCOME") throw new Error("Receitas exigem categoria de receita.");
  if (input.type === "EXPENSE" && category.type !== "EXPENSE") throw new Error("Despesas exigem categoria de despesa.");
}

type BalanceInput = Pick<TransactionInput, "accountId" | "destinationAccountId" | "type" | "amountInCents">;

type BalanceDelta = {
  accountId: string;
  deltaInCents: number;
};

type TransactionRunner = Parameters<Parameters<typeof runTransaction>[1]>[0];

export function balanceDeltas(input: BalanceInput): BalanceDelta[] {
  if (input.type === "INCOME") return [{ accountId: input.accountId, deltaInCents: input.amountInCents }];
  if (input.type === "EXPENSE") return [{ accountId: input.accountId, deltaInCents: -input.amountInCents }];
  return [
    { accountId: input.accountId, deltaInCents: -input.amountInCents },
    { accountId: input.destinationAccountId ?? "", deltaInCents: input.amountInCents },
  ].filter((delta) => delta.accountId);
}

export function reverseBalanceDeltas(input: BalanceInput) {
  return balanceDeltas(input).map((delta) => ({ ...delta, deltaInCents: -delta.deltaInCents }));
}

async function applyBalanceDeltas(dbTransaction: TransactionRunner, db: Firestore, deltas: BalanceDelta[]) {
  const mergedDeltas = mergeBalanceDeltas(deltas).filter((delta) => delta.deltaInCents !== 0);
  const accountSnapshots = await Promise.all(
    mergedDeltas.map(async (delta) => {
      const accountRef = doc(db, collections.accounts, delta.accountId).withConverter(accountConverter);
      const snapshot = await dbTransaction.get(accountRef);
      return { accountRef, snapshot, delta };
    }),
  );

  for (const { accountRef, delta, snapshot } of accountSnapshots) {
    if (!snapshot.exists()) throw new Error("Conta nao encontrada.");
    const account = snapshot.data();
    dbTransaction.update(accountRef, {
      currentBalanceInCents: account.currentBalanceInCents + delta.deltaInCents,
      updatedAt: Timestamp.now(),
    });
  }
}

export function mergeBalanceDeltas(deltas: BalanceDelta[]) {
  const byAccount = new Map<string, number>();
  for (const delta of deltas) {
    byAccount.set(delta.accountId, (byAccount.get(delta.accountId) ?? 0) + delta.deltaInCents);
  }
  return Array.from(byAccount.entries()).map(([accountId, deltaInCents]) => ({ accountId, deltaInCents }));
}

function hasClientSideFilters(filters: TransactionFilters) {
  return Boolean(filters.status || filters.accountId || filters.minAmountInCents !== undefined || filters.maxAmountInCents !== undefined || filters.search?.trim());
}

function matchesClientSideFilters(item: Transaction, filters: TransactionFilters) {
  if (filters.status && transactionStatus(item) !== filters.status) return false;
  if (filters.accountId && item.accountId !== filters.accountId && item.destinationAccountId !== filters.accountId) return false;
  if (filters.minAmountInCents !== undefined && item.amountInCents < filters.minAmountInCents) return false;
  if (filters.maxAmountInCents !== undefined && item.amountInCents > filters.maxAmountInCents) return false;
  if (filters.search?.trim()) {
    const search = filters.search.trim().toLowerCase();
    return Boolean(item.description?.toLowerCase().includes(search));
  }
  return true;
}
