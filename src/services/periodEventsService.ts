import { Timestamp, collection, documentId, getDocs, getDocsFromServer, limit, orderBy, query, startAfter, where, type CollectionReference, type QueryDocumentSnapshot, type QuerySnapshot } from "firebase/firestore";
import { transactionStatus } from "../business/transactionLifecycle";
import { collections } from "../firebase/collections";
import { firestore } from "../firebase/config";
import type { Transaction } from "../types/transaction";
import { createConverter } from "./firestoreConverters";

export type PeriodEventSource = "default" | "server";

const transactionConverter = createConverter<Transaction>();

export async function listUserEventsInPeriod<T>(
  events: CollectionReference<T>,
  userId: string,
  dateField: string,
  startDate: Date,
  endDate: Date,
  source: PeriodEventSource = "default",
) {
  if (endDate < startDate) return [];
  const constraints = [
    where("userId", "==", userId),
    where(dateField, ">=", Timestamp.fromDate(startDate)),
    // Inclui também os microssegundos do último milissegundo do dia.
    where(dateField, "<", Timestamp.fromMillis(endDate.getTime() + 1)),
    orderBy(dateField, "desc"),
    orderBy(documentId(), "desc"),
  ];
  const pageSize = 100;
  const read = source === "server" ? getDocsFromServer : getDocs;
  const items: T[] = [];
  let cursor: QueryDocumentSnapshot<T> | undefined;
  do {
    const page: QuerySnapshot<T> = await read(query(events, ...constraints, ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)));
    items.push(...page.docs.map((item) => item.data()));
    cursor = page.size === pageSize ? page.docs.at(-1) : undefined;
  } while (cursor);
  return items;
}

export function listTransactionsInPeriod(userId: string, startDate: Date, endDate: Date, source?: PeriodEventSource) {
  // A #41 indexa a efetivação em date nos efetivados, a data prevista nos demais
  // e preserva date como data realizada nos legados sem situação.
  return listUserEventsInPeriod(collection(firestore, collections.transactions).withConverter(transactionConverter),
    userId, "date", startDate, endDate, source);
}

export async function listSettledTransactionsInPeriod(userId: string, startDate: Date, endDate: Date, source?: PeriodEventSource) {
  const transactions = await listTransactionsInPeriod(userId, startDate, endDate, source);
  return transactions.filter((item) => transactionStatus(item) === "SETTLED");
}
