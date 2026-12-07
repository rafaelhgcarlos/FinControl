import { Timestamp, collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { collections } from "../firebase/collections";
import { firestore } from "../firebase/config";
import type { CardInvoice, CreditCard } from "../types/creditCard";
import type { RecurringTransaction } from "../types/recurringTransaction";
import type { Transaction } from "../types/transaction";
import { transactionSituation } from "../business/transactionLifecycle";
import { advanceRecurringDate } from "./recurringTransactionsService";
import { toSaoPauloDateKey } from "../utils/date";
import { createConverter } from "./firestoreConverters";
import { listTransactionsInPeriod } from "./periodEventsService";
import { listCards, listInvoicesInPeriod } from "../features/cards/services/cardsQueriesService";
import { invoiceOpenAmount } from "../features/cards/services/cardsCalculations";
import { loadInvoiceReservations, type InvoiceReservation } from "../features/cards/services/invoicePaymentPlansService";

export { saoPauloMonthRange } from "../utils/date";

type BaseCalendarEvent = {
  id: string;
  date: Date;
  dateKey: string;
  title: string;
  amountInCents: number;
  direction: Transaction["type"];
  status?: string;
};

export type InvoiceCalendarEvent = BaseCalendarEvent & {
  kind: "INVOICE";
  invoiceId: string;
  cardId: string;
  reservation?: InvoiceReservation;
};

export type CalendarEvent = InvoiceCalendarEvent | (BaseCalendarEvent & {
  kind: "TRANSACTION" | "RECURRENCE";
  transaction?: Transaction;
});

const recurrenceConverter = createConverter<RecurringTransaction>();

export async function listCalendarEvents(userId: string, startDate: Date, endDate: Date) {
  if (endDate < startDate) throw new Error("Intervalo de calendario invalido.");
  const [transactions, invoices, cards, recurrencesSnapshot] = await Promise.all([
    listTransactionsInPeriod(userId, startDate, endDate),
    listInvoicesInPeriod(userId, startDate, endDate),
    listCards(userId),
    getDocs(query(collection(firestore, collections.recurringTransactions).withConverter(recurrenceConverter), where("userId", "==", userId), where("nextOccurrenceDate", "<=", Timestamp.fromDate(endDate)), orderBy("nextOccurrenceDate", "asc"), limit(200))),
  ]);
  const openInvoices = invoices.filter((invoice) => invoiceOpenAmount(invoice) > 0);
  const reservations = await loadInvoiceReservations(openInvoices);
  return buildCalendarEvents({
    transactions, invoices: openInvoices, cards, reservations, recurrences: recurrencesSnapshot.docs.map((item) => item.data()), startDate, endDate,
  });
}

export function buildCalendarEvents({ transactions, invoices, cards, reservations, recurrences, startDate, endDate }: {
  transactions: Transaction[];
  invoices: CardInvoice[];
  cards: CreditCard[];
  reservations: ReadonlyMap<string, InvoiceReservation>;
  recurrences: RecurringTransaction[];
  startDate: Date;
  endDate: Date;
}) {
  const events: CalendarEvent[] = transactions.map((item) => ({
    id: `transaction_${item.id}`, date: item.date, dateKey: toSaoPauloDateKey(item.date), kind: "TRANSACTION",
    title: item.description || (item.type === "INCOME" ? "Receita" : item.type === "EXPENSE" ? "Despesa" : "Transferência"),
    amountInCents: item.amountInCents, direction: item.type, status: transactionSituation(item), transaction: item,
  }));
  const cardNames = new Map(cards.map(({ id, name }) => [id, name]));
  // As parcelas já compõem o total da fatura. A reserva só acrescenta uma instrução
  // de planejamento ao compromisso que permanece no vencimento.
  for (const invoice of invoices) {
    const amountInCents = invoiceOpenAmount(invoice);
    if (amountInCents <= 0) continue;
    events.push({
      id: `invoice_${invoice.id}`, invoiceId: invoice.id, cardId: invoice.cardId, date: invoice.dueDate,
      dateKey: toSaoPauloDateKey(invoice.dueDate), kind: "INVOICE", title: cardNames.get(invoice.cardId) ?? "Cartão",
      amountInCents, direction: "EXPENSE", status: invoice.status, reservation: reservations.get(invoice.id),
    });
  }

  const materialized = new Set(transactions.filter((item) => item.recurringTransactionId).map((item) => `${item.recurringTransactionId}_${item.occurrenceKey ?? toSaoPauloDateKey(item.plannedDate ?? item.date)}`));
  for (const recurrence of recurrences) {
    for (const date of resolveRecurringOccurrencesInRange(recurrence, startDate, endDate)) {
      const key = `${recurrence.id}_${toSaoPauloDateKey(date)}`;
      if (materialized.has(key)) continue;
      events.push({ id: `recurrence_${key}`, date, dateKey: toSaoPauloDateKey(date), kind: "RECURRENCE", title: recurrence.description, amountInCents: recurrence.amountInCents, direction: recurrence.type, status: "EXPECTED" });
    }
  }
  return events.sort((left, right) => left.date.getTime() - right.date.getTime() || left.id.localeCompare(right.id));
}

export function resolveRecurringOccurrencesInRange(recurrence: RecurringTransaction, startDate: Date, endDate: Date, maxOccurrences = 400) {
  if (recurrence.status !== "ACTIVE") return [];
  const dates: Date[] = [];
  let next = recurrence.nextOccurrenceDate;
  let inspected = 0;
  while (next < startDate && inspected < maxOccurrences) {
    next = advanceRecurringDate(next, recurrence.frequency, recurrence.startDate.getDate());
    inspected += 1;
  }
  while (next <= endDate && dates.length < maxOccurrences) {
    if (!recurrence.endDate || next <= recurrence.endDate) dates.push(next);
    next = advanceRecurringDate(next, recurrence.frequency, recurrence.startDate.getDate());
  }
  return dates;
}

export function groupCalendarEventsByDate(events: CalendarEvent[]) {
  return events.reduce<Record<string, CalendarEvent[]>>((groups, event) => {
    (groups[event.dateKey] ??= []).push(event);
    return groups;
  }, {});
}
