import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "../../../components/Button";
import { CurrencyInput } from "../../../components/CurrencyInput";
import { FormField } from "../../../components/FormField";
import { Input } from "../../../components/Input";
import { Select } from "../../../components/Select";
import { useActionLock } from "../../../hooks/useActionLock";
import type { CardInvoice } from "../../../types/creditCard";
import { formatDatePtBr, saoPauloMonthRange, toSaoPauloDateKey } from "../../../utils/date";
import { getFriendlyFirebaseError } from "../../../utils/firebaseErrors";
import { formatCurrencyFromCents, parseCurrencyToCents } from "../../../utils/money";
import { invoiceOpenAmount } from "../services/cardsCalculations";
import { listInvoicePlanIncome, saveInvoicePaymentPlan, type InvoiceReservation } from "../services/invoicePaymentPlansService";

export function InvoicePlanning({ invoice, reservation, onSaved, disabled }: {
  invoice: CardInvoice;
  reservation?: InvoiceReservation;
  onSaved: () => Promise<void>;
  disabled: boolean;
}) {
  const id = useId();
  const dueMonth = toSaoPauloDateKey(invoice.dueDate).slice(0, 7);
  const [editing, setEditing] = useState(false);
  const [month, setMonth] = useState(dueMonth);
  const [incomeId, setIncomeId] = useState("");
  const [amount, setAmount] = useState(0);
  const [options, setOptions] = useState<{ month: string; items?: Awaited<ReturnType<typeof listInvoicePlanIncome>>; error?: string }>();
  const [saveError, setSaveError] = useState("");
  const { isActionPending, runAction } = useActionLock();
  const busy = isActionPending();
  const remaining = invoiceOpenAmount(invoice);
  const currentOptions = options?.month === month ? options : undefined;

  useEffect(() => {
    if (!editing) return;
    let active = true;
    const [year, monthNumber] = month.split("-").map(Number);
    const range = saoPauloMonthRange(year, monthNumber - 1);
    void listInvoicePlanIncome(invoice, range.startDate, range.endDate).then((items) => {
      if (active) setOptions({ month, items });
    }, (error) => {
      if (active) setOptions({ month, error: getFriendlyFirebaseError(error, "Não foi possível carregar os recebimentos.") });
    });
    return () => { active = false; };
  }, [editing, invoice, month]);

  function openEditor() {
    setMonth(reservation ? toSaoPauloDateKey(reservation.date).slice(0, 7) : dueMonth);
    setIncomeId(reservation ? invoice.paymentPlan?.incomeTransactionId ?? "" : "");
    setAmount(reservation?.amountInCents || remaining);
    setOptions(undefined);
    setSaveError("");
    setEditing(true);
  }

  function save(useDueDate: boolean) {
    void runAction("invoice:plan", async () => {
      setSaveError("");
      try {
        await saveInvoicePaymentPlan(invoice.userId, invoice.id, useDueDate ? null : { incomeTransactionId: incomeId, amountInCents: amount });
        setEditing(false);
        await onSaved();
      } catch (error) {
        setSaveError(getFriendlyFirebaseError(error, "Não foi possível salvar o planejamento."));
      }
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    save(false);
  }

  if (remaining === 0) return null;
  return (
    <section className="space-y-3 rounded-surface border border-border p-4" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className="text-sm font-semibold">Planejamento da fatura</h3>
      <p className="text-sm">Vence em {formatDatePtBr(invoice.dueDate)}</p>
      {reservation && reservation.amountInCents > 0 ? (
        <p className="text-sm">Separar em {formatDatePtBr(reservation.date)} · {formatCurrencyFromCents(reservation.amountInCents)}{reservation.description ? ` · ${reservation.description}` : ""}</p>
      ) : invoice.paymentPlan ? (
        <p className="text-sm text-muted-foreground">{reservation ? "Reserva utilizada." : "Recebimento vinculado indisponível."}</p>
      ) : <p className="text-sm text-muted-foreground">Pagamento planejado para o vencimento.</p>}
      {saveError ? <p className="text-sm" role="alert">{saveError}</p> : null}
      {editing ? (
        <form className="space-y-3" onSubmit={submit}>
          <FormField id={`${id}-month`} label="Mês do recebimento">
            <Input id={`${id}-month`} type="month" max={dueMonth} value={month} disabled={busy || disabled} onChange={(event) => {
              if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) return;
              setMonth(event.target.value);
              setIncomeId("");
            }} />
          </FormField>
          <FormField id={`${id}-income`} label="Recebimento">
            <Select id={`${id}-income`} disabled={busy || disabled || !currentOptions?.items?.length} value={incomeId} onChange={(event) => {
              setIncomeId(event.target.value);
              const selected = currentOptions?.items?.find(({ income }) => income.id === event.target.value);
              if (selected) setAmount(Math.min(remaining, selected.income.amountInCents));
            }}>
              <option value="">{!currentOptions ? "Carregando recebimentos…" : currentOptions.items?.length ? "Selecione" : "Nenhum recebimento elegível"}</option>
              {currentOptions?.items?.map(({ income, date }) => (
                <option key={income.id} value={income.id}>{formatDatePtBr(date)} · {income.description || "Receita"} · {formatCurrencyFromCents(income.amountInCents)}</option>
              ))}
            </Select>
          </FormField>
          {currentOptions?.error ? <p role="alert" className="text-sm">{currentOptions.error}</p> : null}
          <FormField id={`${id}-amount`} label="Valor a reservar">
            <CurrencyInput id={`${id}-amount`} disabled={busy || disabled} value={formatCurrencyFromCents(amount)} onChange={(event) => setAmount(parseCurrencyToCents(event.target.value))} />
          </FormField>
          <p className="text-sm text-muted-foreground">O saldo da conta muda quando você efetiva o pagamento.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || disabled || amount <= 0 || !currentOptions?.items?.some(({ income }) => income.id === incomeId)}>Salvar reserva</Button>
            <Button variant="secondary" disabled={busy || disabled} onClick={() => setEditing(false)}>Cancelar</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy || disabled} onClick={openEditor}>{invoice.paymentPlan ? "Editar reserva" : "Vincular a recebimento"}</Button>
          {invoice.paymentPlan ? <Button variant="secondary" disabled={busy || disabled} onClick={() => save(true)}>Planejar pelo vencimento</Button> : null}
        </div>
      )}
    </section>
  );
}
