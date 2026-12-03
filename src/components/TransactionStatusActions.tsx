import { confirmTransactionLabel, transactionSituation, transactionSituationLabels, transactionStatus } from "../business/transactionLifecycle";
import type { Transaction } from "../types/transaction";
import { Badge } from "./Badge";
import { Button } from "./Button";

type StatusFields = Pick<Transaction, "type" | "status" | "date" | "plannedDate">;

export function TransactionStatusBadge({ transaction }: { transaction: StatusFields }) {
  const situation = transactionSituation(transaction);
  const variant = situation === "OVERDUE" ? "danger" : situation === "PLANNED" ? "warning" : situation === "SETTLED" ? "success" : "neutral";
  return <Badge variant={variant}>{transactionSituationLabels[situation]}</Badge>;
}

export function TransactionStatusActions({ transaction, busy, allowReverse, onAction }: {
  transaction: StatusFields;
  busy: boolean;
  allowReverse?: boolean;
  onAction: (action: "confirm" | "cancel" | "reverse") => void;
}) {
  const status = transactionStatus(transaction);
  if (status === "PLANNED") return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy} variant="secondary" onClick={() => onAction("confirm")}>{confirmTransactionLabel(transaction.type)}</Button>
      <Button disabled={busy} variant="ghost" onClick={() => onAction("cancel")}>Cancelar previsão</Button>
    </div>
  );
  if (status === "SETTLED" && allowReverse) {
    return <Button disabled={busy} variant="ghost" onClick={() => onAction("reverse")}>Reverter efetivação</Button>;
  }
  return null;
}
