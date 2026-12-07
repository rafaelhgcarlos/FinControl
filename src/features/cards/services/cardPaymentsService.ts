import { FirebaseError } from "firebase/app";
import { Timestamp, doc, getDocFromServer, runTransaction } from "firebase/firestore";
import { collections } from "../../../firebase/collections";
import { firestore } from "../../../firebase/config";
import type { CardInvoice, CardPayment, CreditCard } from "../../../types/creditCard";
import { invoiceOpenAmount, normalizeInvoice } from "./cardsCalculations";
import { createConverter } from "../../../services/firestoreConverters";

const invoiceConverter = createConverter<CardInvoice>();
const cardConverter = createConverter<CreditCard>();
const paymentConverter = createConverter<CardPayment>();

export type InvoicePaymentRequest = {
  operationId: string;
  invoiceId: string;
  accountId: string;
  amountInCents: number;
};

export class PaymentRejectedError extends Error {}

function paymentResult(payment: CardPayment, userId: string, request: InvoicePaymentRequest) {
  if (payment.userId !== userId || payment.invoiceId !== request.invoiceId || payment.accountId !== request.accountId || payment.amountInCents !== request.amountInCents) {
    throw new PaymentRejectedError("Esta confirmação pertence a outro pagamento.");
  }
  return payment.reversedAt ? "reversed" : "paid";
}

export async function payInvoice(userId: string, { operationId, invoiceId, accountId, amountInCents }: InvoicePaymentRequest) {
  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0) throw new PaymentRejectedError("Informe um valor de pagamento maior que zero.");
  if (!operationId || !invoiceId || !accountId) throw new PaymentRejectedError("Selecione a fatura e a conta de pagamento.");
  const now = Timestamp.now();
  const invoiceRef = doc(firestore, collections.cardInvoices, invoiceId).withConverter(invoiceConverter);
  const accountRef = doc(firestore, collections.accounts, accountId);
  const paymentRef = doc(firestore, collections.cardPayments, `invoice-payment_${operationId}`).withConverter(paymentConverter);
  const request = { operationId, invoiceId, accountId, amountInCents };
  return runTransaction(firestore, async (transaction) => {
    // O mesmo documento identifica a confirmação original, inclusive após estorno.
    const existing = (await transaction.get(paymentRef)).data();
    if (existing) return paymentResult(existing, userId, request);
    const invoiceSnapshot = await transaction.get(invoiceRef);
    if (!invoiceSnapshot.exists()) throw new PaymentRejectedError("Fatura não encontrada.");
    const invoice = invoiceSnapshot.data();
    if (invoice.userId !== userId) throw new PaymentRejectedError("Fatura indisponível.");
    if (amountInCents > invoiceOpenAmount(invoice)) throw new PaymentRejectedError("O valor supera o restante da fatura. Atualize os valores e revise o pagamento.");
    const cardRef = doc(firestore, collections.cards, invoice.cardId).withConverter(cardConverter);
    const [cardSnapshot, accountSnapshot] = await Promise.all([transaction.get(cardRef), transaction.get(accountRef)]);
    const card = cardSnapshot.data();
    const account = accountSnapshot.data();
    if (!card || card.userId !== userId) throw new PaymentRejectedError("Cartão indisponível.");
    if (!account || account.userId !== userId || account.status !== "ACTIVE") throw new PaymentRejectedError("Selecione uma conta ativa.");
    const updatedInvoice = normalizeInvoice({ ...invoice, paidInCents: invoice.paidInCents + amountInCents }, now.toDate());
    transaction.update(accountRef, { currentBalanceInCents: (account.currentBalanceInCents as number) - amountInCents, updatedAt: now });
    transaction.update(cardRef, { committedLimitInCents: Math.max(0, card.committedLimitInCents - amountInCents), updatedAt: now });
    transaction.update(invoiceRef, { paidInCents: updatedInvoice.paidInCents, status: updatedInvoice.status, updatedAt: now });
    transaction.set(paymentRef.withConverter(null), { userId, cardId: invoice.cardId, invoiceId, accountId, amountInCents, paidAt: now, createdAt: now, updatedAt: now });
    return "paid";
  }).catch(async (error: unknown) => {
    if (error instanceof FirebaseError && error.code === "permission-denied") {
      const existing = (await getDocFromServer(paymentRef)).data();
      if (existing) return paymentResult(existing, userId, request);
    }
    throw error;
  });
}

export async function reverseCardPayment(userId: string, paymentId: string) {
  const now = Timestamp.now();
  const paymentRef = doc(firestore, collections.cardPayments, paymentId).withConverter(paymentConverter);
  return runTransaction(firestore, async (transaction) => {
    const paymentSnapshot = await transaction.get(paymentRef);
    if (!paymentSnapshot.exists()) return false;
    const payment = paymentSnapshot.data();
    if (payment.userId !== userId) throw new Error("Pagamento de outro usuario.");
    if (payment.reversedAt) return false;
    const invoiceRef = doc(firestore, collections.cardInvoices, payment.invoiceId).withConverter(invoiceConverter);
    const cardRef = doc(firestore, collections.cards, payment.cardId).withConverter(cardConverter);
    const accountRef = doc(firestore, collections.accounts, payment.accountId);
    const [invoiceSnapshot, cardSnapshot, accountSnapshot] = await Promise.all([transaction.get(invoiceRef), transaction.get(cardRef), transaction.get(accountRef)]);
    if (!invoiceSnapshot.exists() || !cardSnapshot.exists() || !accountSnapshot.exists()) throw new Error("Dados do pagamento nao encontrados.");
    const invoice = invoiceSnapshot.data();
    const card = cardSnapshot.data();
    const account = accountSnapshot.data();
    if (invoice.userId !== userId || card.userId !== userId || account.userId !== userId) throw new Error("Dados de outro usuario.");
    if (invoice.cardId !== card.id || invoice.paidInCents < payment.amountInCents) throw new Error("O pagamento não corresponde ao saldo registrado na fatura.");
    const updatedInvoice = normalizeInvoice({ ...invoice, paidInCents: invoice.paidInCents - payment.amountInCents }, now.toDate());
    transaction.update(accountRef, { currentBalanceInCents: (account.currentBalanceInCents as number) + payment.amountInCents, updatedAt: now });
    transaction.update(cardRef, {
      committedLimitInCents: card.committedLimitInCents + payment.amountInCents,
      lastReversedPaymentId: payment.id,
      updatedAt: now,
    });
    transaction.update(invoiceRef, { paidInCents: updatedInvoice.paidInCents, status: updatedInvoice.status, updatedAt: now });
    transaction.update(paymentRef, { reversedAt: now, updatedAt: now });
    return true;
  }).catch(async (error: unknown) => {
    // Se outra transação já gravou o estorno, a regra pode rejeitar a tentativa concorrente
    // antes que o SDK consiga repetir a leitura. Confirma o registro no servidor.
    if (error instanceof FirebaseError && error.code === "permission-denied") {
      const payment = (await getDocFromServer(paymentRef)).data();
      if (payment?.userId === userId && payment.reversedAt) return false;
    }
    throw error;
  });
}
