import { Timestamp, collection, getDocs, limit, orderBy, query, startAfter, where, type Query, type QueryDocumentSnapshot, type QuerySnapshot } from "firebase/firestore";
import { collections } from "../../../firebase/collections";
import { firestore } from "../../../firebase/config";
import type { CardInstallment, CardInvoice, CardPayment, CardPurchase, CreditCard } from "../../../types/creditCard";
import { normalizeInvoice } from "./cardsCalculations";
import { createConverter } from "../../../services/firestoreConverters";
import { listUserEventsInPeriod, type PeriodEventSource } from "../../../services/periodEventsService";

const cardConverter = createConverter<CreditCard>();
const purchaseConverter = createConverter<CardPurchase>();
const installmentConverter = createConverter<CardInstallment>();
const invoiceConverter = createConverter<CardInvoice>();
const paymentConverter = createConverter<CardPayment>();

export async function listCards(userId: string) {
  const cards = await listAll(query(collection(firestore, collections.cards).withConverter(cardConverter), where("userId", "==", userId)));
  return cards.sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}

export async function listInvoices(userId: string, cardId?: string) {
  const invoices = await listAll(query(collection(firestore, collections.cardInvoices).withConverter(invoiceConverter), ...cardScope(userId, cardId)));
  return invoices.map((invoice) => normalizeInvoice(invoice)).sort((left, right) => right.dueDate.getTime() - left.dueDate.getTime());
}

export async function listInvoicesInPeriod(userId: string, startDate: Date, endDate: Date) {
  // A agenda usa o índice de vencimento ascendente e a data persistida da fatura.
  const invoices = await listAll(query(collection(firestore, collections.cardInvoices).withConverter(invoiceConverter),
    where("userId", "==", userId), where("dueDate", ">=", Timestamp.fromDate(startDate)),
    where("dueDate", "<", Timestamp.fromMillis(endDate.getTime() + 1)), orderBy("dueDate", "asc")));
  return invoices.map((invoice) => normalizeInvoice(invoice));
}

export async function listInstallments(userId: string, cardId?: string) {
  const installments = await listAll(query(collection(firestore, collections.cardInstallments).withConverter(installmentConverter), ...cardScope(userId, cardId)));
  return installments.sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime());
}

export async function listPurchases(userId: string, cardId?: string) {
  const purchases = await listAll(query(collection(firestore, collections.cardPurchases).withConverter(purchaseConverter), ...cardScope(userId, cardId)));
  return purchases.sort((left, right) => right.purchaseDate.getTime() - left.purchaseDate.getTime());
}

export function listPurchasesInPeriod(userId: string, startDate: Date, endDate: Date, source?: PeriodEventSource) {
  return listUserEventsInPeriod(collection(firestore, collections.cardPurchases).withConverter(purchaseConverter),
    userId, "purchaseDate", startDate, endDate, source);
}

export async function listCardPaymentsInPeriod(userId: string, startDate: Date, endDate: Date, source?: PeriodEventSource) {
  const payments = await listUserEventsInPeriod(collection(firestore, collections.cardPayments).withConverter(paymentConverter),
    userId, "paidAt", startDate, endDate, source);
  return payments.filter((payment) => !payment.reversedAt);
}

export async function listCardPayments(userId: string, cardId?: string) {
  const payments = await listAll(query(collection(firestore, collections.cardPayments).withConverter(paymentConverter), ...cardScope(userId, cardId)));
  return payments.sort((left, right) => right.paidAt.getTime() - left.paidAt.getTime());
}

function cardScope(userId: string, cardId?: string) {
  return [where("userId", "==", userId), ...(cardId ? [where("cardId", "==", cardId)] : [])];
}

async function listAll<T>(base: Query<T>) {
  const pageSize = 100;
  const items: T[] = [];
  let cursor: QueryDocumentSnapshot<T> | undefined;
  do {
    const page: QuerySnapshot<T> = await getDocs(query(base, ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)));
    items.push(...page.docs.map((snapshot) => snapshot.data()));
    cursor = page.size === pageSize ? page.docs.at(-1) : undefined;
  } while (cursor);
  return items;
}
