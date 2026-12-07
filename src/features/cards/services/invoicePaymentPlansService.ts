import { Timestamp, deleteField, doc, getDoc, runTransaction } from "firebase/firestore";
import { transactionEffectiveDate, transactionStatus } from "../../../business/transactionLifecycle";
import { collections } from "../../../firebase/collections";
import { firestore } from "../../../firebase/config";
import { createConverter } from "../../../services/firestoreConverters";
import { listTransactionsInPeriod } from "../../../services/periodEventsService";
import type { CardInvoice } from "../../../types/creditCard";
import type { Transaction } from "../../../types/transaction";
import { toSaoPauloDateKey } from "../../../utils/date";
import { invoiceOpenAmount } from "./cardsCalculations";

const invoiceConverter = createConverter<CardInvoice>();
const transactionConverter = createConverter<Transaction>();

function incomeRef(id: string) {
  return doc(firestore, collections.transactions, id).withConverter(transactionConverter);
}

function eligibleIncomeDate(invoice: CardInvoice, income?: Transaction) {
  if (!income || income.userId !== invoice.userId || income.type !== "INCOME" || transactionStatus(income) === "CANCELED") return;
  const date = transactionStatus(income) === "SETTLED" ? transactionEffectiveDate(income) : income.plannedDate ?? income.date;
  if (toSaoPauloDateKey(date) < toSaoPauloDateKey(invoice.dueDate)) return date;
}

export async function listInvoicePlanIncome(invoice: CardInvoice, startDate: Date, endDate: Date) {
  const incomes = await listTransactionsInPeriod(invoice.userId, startDate, endDate);
  return incomes.flatMap((income) => {
    const date = eligibleIncomeDate(invoice, income);
    return date ? [{ income, date }] : [];
  });
}

export type InvoiceReservation = { date: Date; amountInCents: number; description?: string };

export async function loadInvoiceReservations(invoices: CardInvoice[]) {
  const ids = new Set(invoices.flatMap(({ paymentPlan }) => paymentPlan ? [paymentPlan.incomeTransactionId] : []));
  const incomes = new Map(await Promise.all([...ids].map(async (id) => [id, (await getDoc(incomeRef(id))).data()] as const)));
  const reservations = new Map<string, InvoiceReservation>();
  for (const invoice of invoices) {
    const plan = invoice.paymentPlan;
    if (!plan) continue;
    const income = incomes.get(plan.incomeTransactionId);
    const date = eligibleIncomeDate(invoice, income);
    if (!date || !income) continue;
    // A reserva é uma indicação de caixa, consumida pelas baixas posteriores ao planejamento.
    const applied = Math.max(0, invoice.paidInCents - plan.paidInCentsAtPlanning);
    const amountInCents = Math.min(invoiceOpenAmount(invoice), income.amountInCents, Math.max(0, plan.amountInCents - applied));
    reservations.set(invoice.id, { date, amountInCents, description: income.description });
  }
  return reservations;
}

export async function saveInvoicePaymentPlan(userId: string, invoiceId: string, plan: { incomeTransactionId: string; amountInCents: number } | null) {
  const ref = doc(firestore, collections.cardInvoices, invoiceId).withConverter(invoiceConverter);
  await runTransaction(firestore, async (transaction) => {
    const invoice = (await transaction.get(ref)).data();
    if (!invoice || invoice.userId !== userId) throw new Error("Fatura indisponível.");
    if (!plan) {
      transaction.update(ref, { paymentPlan: deleteField(), updatedAt: Timestamp.now() });
      return;
    }
    if (!plan.incomeTransactionId) throw new Error("Selecione um recebimento.");
    const income = (await transaction.get(incomeRef(plan.incomeTransactionId))).data();
    if (!income || !eligibleIncomeDate(invoice, income)) throw new Error("Selecione um recebimento anterior ao vencimento.");
    if (!Number.isSafeInteger(plan.amountInCents) || plan.amountInCents <= 0 || plan.amountInCents > Math.min(invoiceOpenAmount(invoice), income.amountInCents)) {
      throw new Error("Informe um valor positivo até o menor valor entre o recebimento e o restante da fatura.");
    }
    transaction.update(ref, { paymentPlan: { ...plan, paidInCentsAtPlanning: invoice.paidInCents }, updatedAt: Timestamp.now() });
  });
}
