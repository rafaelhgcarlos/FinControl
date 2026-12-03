import type { UserScopedEntity } from "./common";

export type TransactionType = "INCOME" | "EXPENSE" | "TRANSFER";
export type TransactionStatus = "PLANNED" | "SETTLED" | "CANCELED";

export type Transaction = UserScopedEntity & {
  amountInCents: number;
  type: TransactionType;
  categoryId?: string;
  accountId: string;
  destinationAccountId?: string;
  // Data indexada para histórico e relatórios. Usa a efetivação quando disponível.
  date: Date;
  status?: TransactionStatus;
  plannedDate?: Date;
  effectiveDate?: Date | null;
  description?: string;
  recurringTransactionId?: string;
  occurrenceKey?: string;
};

export type TransactionFilters = {
  status?: TransactionStatus;
  startDate?: Date;
  endDate?: Date;
  type?: TransactionType | "ALL";
  categoryId?: string;
  accountId?: string;
  minAmountInCents?: number;
  maxAmountInCents?: number;
  search?: string;
};
