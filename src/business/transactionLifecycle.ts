import type { Transaction, TransactionStatus, TransactionType } from "../types/transaction";
import { toSaoPauloDateKey } from "../utils/date";

export function transactionStatus(transaction: Pick<Transaction, "status">): TransactionStatus {
  return transaction.status ?? "SETTLED";
}

export function transactionEffectiveDate(transaction: Pick<Transaction, "date" | "effectiveDate">) {
  return transaction.effectiveDate ?? transaction.date;
}

export function transactionSituation(transaction: Pick<Transaction, "status" | "date" | "plannedDate">, today = new Date()) {
  const status = transactionStatus(transaction);
  if (status === "PLANNED" && toSaoPauloDateKey(transaction.plannedDate ?? transaction.date) < toSaoPauloDateKey(today)) return "OVERDUE";
  return status;
}

export const transactionSituationLabels = {
  PLANNED: "Previsto", OVERDUE: "Em atraso", SETTLED: "Efetivado", CANCELED: "Cancelado",
};

export function confirmTransactionLabel(type: TransactionType) {
  if (type === "INCOME") return "Marcar como recebido";
  if (type === "EXPENSE") return "Marcar como pago";
  return "Efetivar transferência";
}
