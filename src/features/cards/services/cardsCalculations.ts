import type { CardInstallment, CardInvoice, CreditCard, InvoiceStatus } from "../../../types/creditCard";
import { saoPauloDayRange, toSaoPauloDateKey } from "../../../utils/date";

export function splitPurchaseIntoInstallments(amountInCents: number, installmentsCount: number) {
  const baseAmount = Math.floor(amountInCents / installmentsCount);
  const remainder = amountInCents % installmentsCount;
  return Array.from({ length: installmentsCount }, (_, index) => baseAmount + (index === 0 ? remainder : 0));
}

export function buildInvoiceDates(cycleDate: Date, closingDay: number, dueDay: number) {
  const [year, month] = toSaoPauloDateKey(cycleDate).split("-").map(Number);
  const closingDate = endOfInvoiceDay(year, month - 1, closingDay);
  const dueDate = endOfInvoiceDay(year, dueDay <= closingDay ? month : month - 1, dueDay);
  return {
    cycleKey: toSaoPauloDateKey(cycleDate).slice(0, 7),
    closingDate,
    dueDate,
  };
}

export function resolveInvoiceCycleDate(purchaseDate: Date, closingDay: number) {
  const [, , day] = toSaoPauloDateKey(purchaseDate).split("-").map(Number);
  return addMonths(purchaseDate, day > closingDay ? 1 : 0);
}

export function addMonths(date: Date, months: number) {
  const [year, month] = toSaoPauloDateKey(date).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1, 12));
}

export function computeInvoiceStatus(dueDate: Date): InvoiceStatus {
  return dueDate < new Date() ? "OVERDUE" : "OPEN";
}

export function invoiceOpenAmount(invoice: Pick<CardInvoice, "totalInCents" | "paidInCents">) {
  return Math.max(0, invoice.totalInCents - invoice.paidInCents);
}

export function normalizeInvoice(invoice: CardInvoice, now = new Date()): CardInvoice {
  if (invoice.totalInCents > 0 && invoiceOpenAmount(invoice) === 0) return { ...invoice, status: "PAID" };
  const status = invoice.dueDate < now ? "OVERDUE" : invoice.closingDate < now ? "CLOSED" : "OPEN";
  return { ...invoice, status };
}

export function sumInstallmentsByInvoice(installments: CardInstallment[]) {
  const totals = new Map<string, number>();
  installments.forEach((installment) => totals.set(installment.invoiceId, (totals.get(installment.invoiceId) ?? 0) + installment.amountInCents));
  return totals;
}

export function buildCardInvoiceId(card: CreditCard, occurrenceDate: Date) {
  const invoice = buildInvoiceDates(resolveInvoiceCycleDate(occurrenceDate, card.closingDay), card.closingDay, card.dueDay);
  return `${card.id}_${invoice.cycleKey}`;
}

function endOfInvoiceDay(year: number, month: number, day: number) {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const key = new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10);
  return saoPauloDayRange(key, key).endDate;
}
