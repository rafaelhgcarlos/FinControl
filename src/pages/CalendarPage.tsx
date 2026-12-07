import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Badge } from "../components/Badge";
import { IconButton } from "../components/ui/IconButton";
import { Card } from "../components/Card";
import { EmptyState } from "../components/EmptyState";
import { ErrorState } from "../components/ErrorState";
import { LoadingState } from "../components/LoadingState";
import { PageHeader } from "../components/PageHeader";
import { TransactionStatusActions, TransactionStatusBadge } from "../components/TransactionStatusActions";
import { useAuth } from "../contexts/AuthContext";
import { groupCalendarEventsByDate, listCalendarEvents, saoPauloMonthRange, type CalendarEvent } from "../services/calendarService";
import { materializeDueForecasts } from "../services/recurringTransactionsService";
import { changeTransactionStatus } from "../services/transactionsService";
import { useActionLock } from "../hooks/useActionLock";
import { useToast } from "../contexts/ToastContext";
import { getFriendlyFirebaseError } from "../utils/firebaseErrors";
import { businessTimeZone, formatDatePtBr, toSaoPauloDateKey } from "../utils/date";
import { formatCurrencyFromCents } from "../utils/money";

const weekdayLabels = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sab", "Dom"];

export function CalendarPage() {
  const { user } = useAuth();
  const toast = useToast();
  const { isActionPending, runAction } = useActionLock();
  const [searchParams, setSearchParams] = useSearchParams();
  const todayKey = toSaoPauloDateKey(new Date());
  const requestedMonth = searchParams.get("mes");
  const monthKey = requestedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) ? requestedMonth : todayKey.slice(0, 7);
  const month = useMemo(() => new Date(`${monthKey}-01T12:00:00Z`), [monthKey]);
  const [selectedDay, setSelectedDay] = useState(() => monthKey === todayKey.slice(0, 7) ? todayKey : `${monthKey}-01`);
  const selectedKey = selectedDay.startsWith(monthKey) ? selectedDay : `${monthKey}-01`;
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadVersion = useRef(0);
  const range = useMemo(() => saoPauloMonthRange(month.getUTCFullYear(), month.getUTCMonth()), [month]);
  const groups = useMemo(() => groupCalendarEventsByDate(events), [events]);
  const invoices = events.filter((event) => event.kind === "INVOICE");
  const selectedEvents = (groups[selectedKey] ?? []).filter((event) => event.kind !== "INVOICE");

  const load = useCallback(async () => {
    if (!user) return;
    const version = ++loadVersion.current;
    setLoading(true);
    setError(null);
    try {
      await materializeDueForecasts(user.uid);
      const next = await listCalendarEvents(user.uid, range.startDate, range.endDate);
      if (loadVersion.current === version) setEvents(next);
    }
    catch { if (loadVersion.current === version) setError("Não foi possível carregar os eventos do período."); }
    finally { if (loadVersion.current === version) setLoading(false); }
  }, [range.endDate, range.startDate, user]);
  useEffect(() => { void load(); }, [load]);

  async function handleStatus(id: string, action: "confirm" | "cancel" | "reverse") {
    if (!user) return;
    await runAction(`transaction:status:${id}`, async () => {
      try {
        const changed = await changeTransactionStatus(user.uid, id, action);
        if (changed) toast.success(action === "confirm" ? "Lançamento efetivado." : "Previsão cancelada.");
        await load();
      } catch (reason) {
        toast.error(getFriendlyFirebaseError(reason, "Não foi possível atualizar o lançamento."));
      }
    });
  }

  function navigate(delta: number) {
    const next = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + delta, 1, 12));
    const key = toSaoPauloDateKey(next);
    setSelectedDay(key);
    setSearchParams({ mes: key.slice(0, 7) });
  }
  const days = buildMonthDays(month);

  return <>
    <PageHeader title="Calendário financeiro" description="Consulte vencimentos, reservas e lançamentos do mês." action={<div className="flex items-center gap-2"><IconButton aria-label="Mês anterior" variant="secondary" onClick={() => navigate(-1)}><ChevronLeft /></IconButton><strong className="min-w-32 text-center capitalize">{month.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: businessTimeZone })}</strong><IconButton aria-label="Próximo mês" variant="secondary" onClick={() => navigate(1)}><ChevronRight /></IconButton></div>} />
    {error ? <ErrorState message={error} /> : loading ? <Card><LoadingState label="Carregando calendario" /></Card> : <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <Card className="overflow-x-auto"><div className="min-w-[560px]"><div className="grid grid-cols-7 gap-1">{weekdayLabels.map((label) => <div key={label} className="py-2 text-center text-xs font-semibold text-slate-500">{label}</div>)}{days.map((day, index) => {
        const dateKey = day ? toSaoPauloDateKey(day) : ""; const dayEvents = day ? groups[dateKey] ?? [] : [];
        return day ? <button key={dateKey} aria-pressed={selectedKey === dateKey} className={`min-h-20 rounded-md border p-2 text-left transition ${selectedKey === dateKey ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40" : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900"}`} onClick={() => setSelectedDay(dateKey)}><span className="text-sm font-medium">{day.getUTCDate()}</span>{dayEvents.length ? <div className="mt-2 flex flex-wrap gap-1">{dayEvents.slice(0, 3).map((event) => <span key={event.id} className={`h-2 w-2 rounded-full ${event.direction === "INCOME" ? "bg-emerald-500" : event.direction === "EXPENSE" ? "bg-rose-500" : "bg-slate-400"}`} />)}{dayEvents.length > 3 ? <span className="text-[10px]">+{dayEvents.length - 3}</span> : null}</div> : null}</button> : <div key={`empty-${index}`} />;
      })}</div></div></Card>
      <div className="space-y-4">
      <Card as="section" aria-label="Faturas em aberto">
        <h2 className="font-semibold">Faturas em aberto</h2>
        {invoices.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nenhuma fatura em aberto neste mês.</p> : (
          <ul className="mt-3 space-y-2">
            {invoices.map((invoice) => (
              <li key={invoice.id}>
                <Link className="block rounded-control border border-border p-3 hover:bg-surface-subtle"
                  to={`/app/cards/${encodeURIComponent(invoice.cardId)}?${new URLSearchParams({ invoice: invoice.invoiceId, agenda: monthKey })}`}>
                  <span className="flex flex-wrap justify-between gap-x-3 font-semibold">
                    <span>{invoice.title}</span><span>{formatCurrencyFromCents(invoice.amountInCents)} em aberto</span>
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">{invoice.dateKey < todayKey ? "Venceu em" : "Vence em"} {formatDatePtBr(invoice.date)}</span>
                  {invoice.reservation && invoice.reservation.amountInCents > 0 ? (
                    <span className="block text-sm text-muted-foreground">Separar em {formatDatePtBr(invoice.reservation.date)} · {formatCurrencyFromCents(invoice.reservation.amountInCents)}</span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="font-semibold">Lançamentos de {selectedKey.split("-").reverse().join("/")}</h2>
        {selectedEvents.length === 0 ? (
          <div className="mt-5"><EmptyState title="Nenhum evento" description="Não há compromissos nesta data." icon={<CalendarDays className="h-6 w-6" />} /></div>
        ) : (
          <div className="mt-4 grid gap-3">
            {selectedEvents.map((event) => {
              const transaction = event.transaction;
              const sign = event.direction === "INCOME" ? "+" : event.direction === "EXPENSE" ? "-" : "";
              return (
                <div key={event.id} className="grid gap-3 rounded-md border border-border p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{event.title}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{sign}{formatCurrencyFromCents(event.amountInCents)}</p>
                    </div>
                    {transaction ? <TransactionStatusBadge transaction={transaction} /> : <Badge>Previsto</Badge>}
                  </div>
                  {transaction ? <TransactionStatusActions transaction={transaction} busy={isActionPending()} onAction={(action) => void handleStatus(transaction.id, action)} /> : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      </div>
    </div>}
  </>;
}

function buildMonthDays(month: Date) {
  const year = month.getUTCFullYear();
  const index = month.getUTCMonth();
  const count = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const leading = (month.getUTCDay() + 6) % 7;
  return [...Array.from({ length: leading }, () => null), ...Array.from({ length: count }, (_, day) => new Date(Date.UTC(year, index, day + 1, 12)))];
}
