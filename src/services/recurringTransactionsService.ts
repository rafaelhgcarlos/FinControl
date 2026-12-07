import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import { collections } from "../firebase/collections";
import { firestore } from "../firebase/config";
import type { Category } from "../types/category";
import type { CreditCard } from "../types/creditCard";
import type { RecurringFrequency, RecurringStatus, RecurringTargetType, RecurringTransaction, RecurringTransactionType } from "../types/recurringTransaction";
import { createCardPurchase } from "../features/cards";
import { createConverter } from "./firestoreConverters";
import { applyTransactionEffects, toFirestorePayload } from "./transactionsService";
import { toSaoPauloDateKey } from "../utils/date";

export { toSaoPauloDateKey } from "../utils/date";

const recurringConverter = createConverter<RecurringTransaction>();

export type RecurringTransactionInput = {
  amountInCents: number;
  type: RecurringTransactionType;
  targetType: RecurringTargetType;
  frequency: RecurringFrequency;
  status: RecurringStatus;
  requiresConfirmation?: boolean;
  categoryId: string;
  accountId?: string;
  cardId?: string;
  description: string;
  startDate: Date;
  endDate?: Date;
  nextOccurrenceDate?: Date;
};

export type ProcessRecurringOptions = {
  today?: Date;
  maxOccurrences?: number;
  db?: Firestore;
};

export async function listRecurringTransactions(userId: string) {
  const snapshot = await getDocs(
    query(
      collection(firestore, collections.recurringTransactions).withConverter(recurringConverter),
      where("userId", "==", userId),
      orderBy("nextOccurrenceDate", "asc"),
      limit(200),
    ),
  );
  return snapshot.docs.map((item) => item.data()).sort((left, right) => left.nextOccurrenceDate.getTime() - right.nextOccurrenceDate.getTime());
}

export async function createRecurringTransaction(userId: string, input: RecurringTransactionInput) {
  validateRecurringInput(input);
  const now = Timestamp.now();
  await setDoc(doc(collection(firestore, collections.recurringTransactions)), {
    userId,
    amountInCents: input.amountInCents,
    type: input.type,
    targetType: input.targetType,
    frequency: input.frequency,
    status: input.status,
    requiresConfirmation: input.targetType === "ACCOUNT" && (input.requiresConfirmation ?? true),
    categoryId: input.categoryId,
    accountId: input.targetType === "ACCOUNT" ? input.accountId : null,
    cardId: input.targetType === "CARD" ? input.cardId : null,
    description: input.description.trim(),
    startDate: Timestamp.fromDate(input.startDate),
    endDate: input.endDate ? Timestamp.fromDate(input.endDate) : null,
    nextOccurrenceDate: Timestamp.fromDate(input.nextOccurrenceDate ?? input.startDate),
    createdAt: now,
    updatedAt: now,
  });
}

export async function updateRecurringTransaction(recurringId: string, input: RecurringTransactionInput) {
  validateRecurringInput(input);
  await updateDoc(doc(firestore, collections.recurringTransactions, recurringId), {
    amountInCents: input.amountInCents,
    type: input.type,
    targetType: input.targetType,
    frequency: input.frequency,
    status: input.status,
    requiresConfirmation: input.targetType === "ACCOUNT" && (input.requiresConfirmation ?? true),
    categoryId: input.categoryId,
    accountId: input.targetType === "ACCOUNT" ? input.accountId : null,
    cardId: input.targetType === "CARD" ? input.cardId : null,
    description: input.description.trim(),
    startDate: Timestamp.fromDate(input.startDate),
    endDate: input.endDate ? Timestamp.fromDate(input.endDate) : null,
    nextOccurrenceDate: Timestamp.fromDate(input.nextOccurrenceDate ?? input.startDate),
    updatedAt: Timestamp.now(),
  });
}

export async function updateRecurringStatus(recurringId: string, status: RecurringStatus) {
  await updateDoc(doc(firestore, collections.recurringTransactions, recurringId), {
    status,
    updatedAt: Timestamp.now(),
  });
}

export async function processDueRecurringTransactions(
  userId: string,
  recurrences: RecurringTransaction[],
  categories: Category[],
  cards: CreditCard[],
  options: ProcessRecurringOptions = {},
) {
  const today = options.today ?? new Date();
  const maxOccurrences = options.maxOccurrences ?? 20;
  const db = options.db ?? firestore;
  let processed = 0;

  for (const recurrence of recurrences) {
    if (processed >= maxOccurrences) break;
    const dueDates = resolveDueOccurrences(recurrence, today, maxOccurrences - processed);
    for (const occurrenceDate of dueDates) {
      const advanced = recurrence.targetType === "CARD"
        ? await processCardOccurrence(userId, recurrence.id, occurrenceDate, cards, categories)
        : await processAccountOccurrence(db, userId, recurrence.id, occurrenceDate, today);
      if (advanced) processed += 1;
    }
  }

  return processed;
}

export async function materializeDueForecasts(userId: string, recurrences?: RecurringTransaction[]) {
  const entries = recurrences ?? await listRecurringTransactions(userId);
  return processDueRecurringTransactions(userId, entries.filter((item) => item.targetType === "ACCOUNT" && item.requiresConfirmation), [], []);
}

export function resolveDueOccurrences(recurrence: RecurringTransaction, today: Date, maxOccurrences: number) {
  if (recurrence.status !== "ACTIVE") return [];
  const dates: Date[] = [];
  let next = startOfSaoPauloDay(recurrence.nextOccurrenceDate);
  const lastAllowed = toSaoPauloDateKey(recurrence.endDate && recurrence.endDate < today ? recurrence.endDate : today);

  while (dates.length < maxOccurrences && toSaoPauloDateKey(next) <= lastAllowed) {
    dates.push(next);
    next = advanceRecurringDate(next, recurrence.frequency, recurrence.startDate.getDate());
  }

  return dates;
}

export function advanceRecurringDate(date: Date, frequency: RecurringFrequency, anchorDay = date.getDate()) {
  const next = new Date(date);
  if (frequency === "WEEKLY") next.setDate(next.getDate() + 7);
  if (frequency === "MONTHLY") {
    next.setDate(1);
    next.setMonth(next.getMonth() + 1);
    next.setDate(Math.min(anchorDay, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
  }
  if (frequency === "YEARLY") {
    const month = next.getMonth();
    next.setDate(1);
    next.setFullYear(next.getFullYear() + 1);
    next.setMonth(month);
    next.setDate(Math.min(anchorDay, new Date(next.getFullYear(), month + 1, 0).getDate()));
  }
  return next;
}

export function buildRecurringOccurrenceId(recurrenceId: string, occurrenceDate: Date) {
  return `recurring_${recurrenceId}_${toSaoPauloDateKey(occurrenceDate)}`;
}

function startOfSaoPauloDay(date: Date) {
  return new Date(`${toSaoPauloDateKey(date)}T12:00:00.000-03:00`);
}

function matchesOccurrence(recurrence: RecurringTransaction | undefined, userId: string, occurrenceDate: Date, target: RecurringTargetType): recurrence is RecurringTransaction {
  return Boolean(recurrence && recurrence.userId === userId && recurrence.targetType === target
    && recurrence.status === "ACTIVE"
    && toSaoPauloDateKey(recurrence.nextOccurrenceDate) === toSaoPauloDateKey(occurrenceDate)
    && (!recurrence.endDate || toSaoPauloDateKey(occurrenceDate) <= toSaoPauloDateKey(recurrence.endDate)));
}

function advanceOccurrence(recurrence: RecurringTransaction, occurrenceDate: Date, now: Timestamp) {
  return {
    nextOccurrenceDate: Timestamp.fromDate(advanceRecurringDate(occurrenceDate, recurrence.frequency, recurrence.startDate.getDate())),
    lastProcessedDate: Timestamp.fromDate(occurrenceDate),
    updatedAt: now,
  };
}

async function processAccountOccurrence(db: Firestore, userId: string, recurrenceId: string, occurrenceDate: Date, today: Date) {
  const recurrenceRef = doc(db, collections.recurringTransactions, recurrenceId).withConverter(recurringConverter);
  const transactionRef = doc(db, collections.transactions, buildRecurringOccurrenceId(recurrenceId, occurrenceDate));
  return runTransaction(db, async (dbTransaction) => {
    const recurrence = (await dbTransaction.get(recurrenceRef)).data();
    if (!matchesOccurrence(recurrence, userId, occurrenceDate, "ACCOUNT")) return false;
    const existing = await dbTransaction.get(transactionRef);
    const now = Timestamp.now();
    if (!existing.exists()) {
      const input = {
        amountInCents: recurrence.amountInCents,
        type: recurrence.type,
        categoryId: recurrence.categoryId,
        accountId: recurrence.accountId ?? "",
        status: recurrence.requiresConfirmation ? "PLANNED" : "SETTLED",
        date: recurrence.requiresConfirmation ? occurrenceDate : today,
        plannedDate: occurrenceDate,
        description: recurrence.description,
      } as const;
      await applyTransactionEffects(dbTransaction, db, userId, undefined, input);
      dbTransaction.set(transactionRef, {
        ...toFirestorePayload(userId, input, now),
        recurringTransactionId: recurrence.id,
        occurrenceKey: toSaoPauloDateKey(occurrenceDate),
        createdAt: now,
      });
    }
    dbTransaction.update(recurrenceRef, advanceOccurrence(recurrence, occurrenceDate, now));
    return true;
  });
}

async function processCardOccurrence(userId: string, recurrenceId: string, occurrenceDate: Date, cards: CreditCard[], categories: Category[]) {
  const ref = doc(firestore, collections.recurringTransactions, recurrenceId).withConverter(recurringConverter);
  const recurrence = (await getDoc(ref)).data();
  if (!matchesOccurrence(recurrence, userId, occurrenceDate, "CARD")) return false;
  try {
    await createCardPurchase(userId, {
      cardId: recurrence.cardId ?? "",
      categoryId: recurrence.categoryId,
      description: recurrence.description,
      amountInCents: recurrence.amountInCents,
      purchaseDate: occurrenceDate,
      installmentsCount: 1,
      firstInstallmentDate: occurrenceDate,
      idempotencyKey: buildRecurringOccurrenceId(recurrence.id, occurrenceDate),
    }, cards, categories);
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("ja foi registrada"))) throw error;
  }
  return runTransaction(firestore, async (transaction) => {
    const latest = (await transaction.get(ref)).data();
    if (!matchesOccurrence(latest, userId, occurrenceDate, "CARD")) return false;
    transaction.update(ref, advanceOccurrence(latest, occurrenceDate, Timestamp.now()));
    return true;
  });
}

function validateRecurringInput(input: RecurringTransactionInput) {
  if (input.amountInCents <= 0) throw new Error("Informe um valor maior que zero.");
  if (!input.description.trim()) throw new Error("Informe a descricao.");
  if (!input.categoryId) throw new Error("Selecione uma categoria.");
  if (input.targetType === "ACCOUNT" && !input.accountId) throw new Error("Selecione uma conta.");
  if (input.targetType === "CARD" && !input.cardId) throw new Error("Selecione um cartao.");
  if (input.endDate && input.endDate < input.startDate) throw new Error("A data final precisa ser posterior ao inicio.");
}
