import { Pencil, Trash2, Undo2 } from "lucide-react";
import { Button } from "../../../components/Button";
import { Badge } from "../../../components/Badge";
import { EmptyState } from "../../../components/EmptyState";
import { IconButton } from "../../../components/ui/IconButton";
import type { Account } from "../../../types/account";
import type { Category } from "../../../types/category";
import type { CardInstallment, CardPayment, CardPurchase } from "../../../types/creditCard";
import { formatDatePtBr } from "../../../utils/date";
import { formatCurrencyFromCents } from "../../../utils/money";

export function PurchasesList({ actionsDisabled = false, categories, onEditPurchase, onPurchase, onRemovePurchase, purchases }: {
  actionsDisabled?: boolean;
  categories: Category[];
  onEditPurchase: (purchase: CardPurchase) => void;
  onPurchase: () => void;
  onRemovePurchase: (purchase: CardPurchase) => void;
  purchases: CardPurchase[];
}) {
  if (purchases.length === 0) return <EmptyState action={<Button disabled={actionsDisabled} onClick={onPurchase}>Registrar compra</Button>} className="mt-0" description="As compras deste cartão aparecerão aqui." size="compact" title="Nenhuma compra registrada" />;
  return <div className="space-y-2">{purchases.map((purchase) => (
    <div className="flex flex-col gap-3 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between" key={purchase.id}>
      <div className="min-w-0"><p className="truncate font-medium">{purchase.description}</p><div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>{categoryName(categories, purchase.categoryId)} • {formatDatePtBr(purchase.purchaseDate)}</span>{purchase.installmentsCount > 1 ? <Badge>{purchase.installmentsCount} parcelas</Badge> : null}</div></div>
      <div className="flex items-center justify-between gap-2 sm:justify-end"><span className="font-semibold">{formatCurrencyFromCents(purchase.amountInCents)}</span><IconButton aria-label="Editar compra" disabled={actionsDisabled} onClick={() => onEditPurchase(purchase)}><Pencil /></IconButton><IconButton aria-label="Excluir compra" disabled={actionsDisabled} onClick={() => onRemovePurchase(purchase)}><Trash2 /></IconButton></div>
    </div>
  ))}</div>;
}

export function InstallmentsList({ actionsDisabled = false, installments, onPurchase }: { actionsDisabled?: boolean; installments: CardInstallment[]; onPurchase: () => void }) {
  if (installments.length === 0) return <EmptyState action={<Button disabled={actionsDisabled} onClick={onPurchase}>Registrar compra</Button>} className="mt-0" description="Compras parceladas aparecerão nesta lista." size="compact" title="Nenhuma parcela registrada" />;
  return <div className="grid gap-2 md:grid-cols-2">{installments.slice(0, 80).map((installment) => (
    <div className="rounded-md border border-border p-3 text-sm" key={installment.id}><div className="flex justify-between gap-3"><span className="truncate font-medium">{installment.description}</span><span className="shrink-0 font-semibold">{formatCurrencyFromCents(installment.amountInCents)}</span></div><div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground"><span>{formatDatePtBr(installment.dueDate)}</span>{installment.installmentsCount > 1 ? <Badge>{installment.installmentNumber}/{installment.installmentsCount}</Badge> : null}</div></div>
  ))}</div>;
}

export function PaymentsList({ accounts, actionsDisabled = false, onRemovePayment, payments }: { accounts: Account[]; actionsDisabled?: boolean; onRemovePayment: (payment: CardPayment) => void; payments: CardPayment[] }) {
  if (payments.length === 0) return <EmptyState className="mt-0" description="Os pagamentos aparecerão após a quitação total ou parcial de uma fatura." size="compact" title="Nenhum pagamento registrado" />;
  return <div className="space-y-2">{payments.map((payment) => {
    const account = accounts.find((item) => item.id === payment.accountId);
    return (
      <div className="flex flex-col gap-3 rounded-md border border-border p-3 text-sm sm:flex-row sm:items-center sm:justify-between" key={payment.id}>
        <div>
          <p className="font-medium">{account?.name ?? "Conta"}</p>
          <p className="mt-1 text-xs text-muted-foreground">{formatDatePtBr(payment.paidAt)}</p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{formatCurrencyFromCents(payment.amountInCents)}</span>
          {payment.reversedAt ? <Badge>Estornado em {formatDatePtBr(payment.reversedAt)}</Badge> : (
            <IconButton aria-label="Estornar pagamento" disabled={actionsDisabled} onClick={() => onRemovePayment(payment)}><Undo2 /></IconButton>
          )}
        </div>
      </div>
    );
  })}</div>;
}

export function categoryName(categories: Category[], categoryId?: string) {
  return categories.find((category) => category.id === categoryId)?.name ?? "Sem categoria";
}
