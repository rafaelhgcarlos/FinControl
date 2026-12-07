import { AlertCircle, ArrowDownRight, ArrowUpRight, CreditCard, Landmark, ChevronDown, ReceiptText, Sparkles, Target } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { EmptyState } from "../components/EmptyState";
import { CategorySpendingChart, IncomeExpenseChart, TrendLineChart } from "../components/FinancialCharts";
import { DashboardSkeleton } from "../components/ui/Skeleton";
import { PageHeader } from "../components/PageHeader";
import { PeriodFilter } from "../components/PeriodFilter";
import * as Accordion from "@radix-ui/react-accordion";
import { BalancePanel } from "../components/BalancePanel";
import { TransactionStatusBadge } from "../components/TransactionStatusActions";
import { useAuth } from "../contexts/AuthContext";
import { ThemeSwitcher } from "../features/preferences/components/ThemeSwitcher";
import { getDefaultDashboardPeriod, getFinancialAnalytics, resolvePeriod, type DashboardPeriod, type FinancialAnalytics, type PeriodPreset } from "../services/analyticsService";
import { formatDatePtBr } from "../utils/date";
import { getFriendlyFirebaseError } from "../utils/firebaseErrors";
import { formatCurrencyFromCents } from "../utils/money";

export function DashboardPage() {
  const { profile, user } = useAuth();
  const [period, setPeriod] = useState<DashboardPeriod>(getDefaultDashboardPeriod);
  const [analytics, setAnalytics] = useState<FinancialAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      setAnalytics(await getFinancialAnalytics(user.uid, period));
      setError(null);
    } catch (reason) {
      setError(getFriendlyFirebaseError(reason, "Nao foi possivel carregar o dashboard."));
    } finally {
      setLoading(false);
    }
  }, [period, user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function handlePresetChange(preset: PeriodPreset) {
    setPeriod(resolvePeriod(preset, period.startDate, period.endDate));
  }

  function handleCustomChange(startDate: Date, endDate: Date) {
    setPeriod(resolvePeriod("custom", startDate, endDate));
  }

  const stats = analytics ? [
    { label: "Receitas do período", value: formatCurrencyFromCents(analytics.incomeInCents), icon: ArrowUpRight, detail: "Entradas consideradas no período", tone: "emerald" as const },
    { label: "Despesas do período", value: formatCurrencyFromCents(analytics.expenseInCents), icon: ReceiptText, detail: analytics.topExpenseCategory ? `Maior impacto: ${analytics.topExpenseCategory.name}` : "Sem categoria dominante", tone: "rose" as const },
    { label: "Resultado do período", value: formatCurrencyFromCents(analytics.resultInCents), icon: analytics.resultInCents >= 0 ? ArrowUpRight : ArrowDownRight, detail: analytics.savingsRate === null ? "Sem receita no período" : `${analytics.savingsRate.toFixed(1)}% da receita preservada`, tone: analytics.resultInCents >= 0 ? "emerald" as const : "rose" as const },
  ] : [];

  return (
    <>
      <PageHeader
        eyebrow={`${formatDatePtBr(period.startDate)} - ${formatDatePtBr(period.endDate)}`}
        title={profile?.displayName ? `Olá, ${profile.displayName.split(" ")[0]}` : "Visão financeira"}
        action={<div className="flex max-w-full flex-wrap items-start gap-2"><PeriodFilter period={period} onPresetChange={handlePresetChange} onCustomChange={handleCustomChange} /><ThemeSwitcher /></div>}
      />
      {error ? <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">{error}</div> : null}
      {loading ? <DashboardSkeleton /> : analytics ? (
        <div className="space-y-4 sm:space-y-5">
          <section className="grid gap-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]" aria-label="Resumo financeiro do período">
            <BalancePanel amount={analytics.totalBalanceInCents} label="Patrimônio disponível" detail="Saldo das contas ativas" />
            <Card className="grid content-center divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              {stats.map(({ label, icon: Icon, value, detail, tone }) => (
                <div key={label} className="flex min-w-0 items-center gap-3 py-3 first:pt-0 last:pb-0 sm:block sm:px-3 sm:py-0">
                  <span className={`inline-grid h-9 w-9 shrink-0 place-items-center rounded-full ${tone === "rose" ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200" : "bg-surface-subtle text-success"}`}><Icon size={18} aria-hidden="true" /></span>
                  <div className="min-w-0 sm:mt-3">
                    <p className="text-xs font-medium text-muted-foreground">{label}</p>
                    <p className="break-words text-xl font-bold tracking-tight tabular-nums">{value}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
                  </div>
                </div>
              ))}
            </Card>
          </section>

          <FinancialRadar analytics={analytics} />

          <CompactList title="Compromissos em aberto" empty={<p className="text-sm text-muted-foreground">Nenhum lançamento previsto.</p>}>
            {analytics.openTransactions.map((transaction) => (
              <Link key={transaction.id} className="flex items-center gap-2 rounded-control px-2 hover:bg-surface-subtle" to="/app/transactions?status=PLANNED">
                <div className="min-w-0 flex-1">
                  <Row label={transaction.description || (transaction.type === "INCOME" ? "Receita" : transaction.type === "EXPENSE" ? "Despesa" : "Transferência")} detail={formatDatePtBr(transaction.plannedDate ?? transaction.date)} value={formatCurrencyFromCents(transaction.amountInCents)} />
                </div>
                <TransactionStatusBadge transaction={transaction} />
              </Link>
            ))}
          </CompactList>

          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <CompactList title="Contas" empty={<EmptyState action={<Button asChild><Link to="/app/accounts">Gerenciar contas</Link></Button>} className="mt-0" description="Cadastre ou reative uma conta para acompanhar seus saldos." icon={<Landmark className="h-5 w-5" />} size="compact" title="Nenhuma conta ativa" />}>
              {analytics.accounts.filter((account) => account.status === "ACTIVE").slice(0, 5).map((account) => (
                <Row key={account.id} label={account.name} value={formatCurrencyFromCents(account.currentBalanceInCents)} />
              ))}
            </CompactList>
            <CompactList title="Faturas" empty={<EmptyState action={<Button asChild variant="secondary"><Link to="/app/cards">Ver cartões</Link></Button>} className="mt-0" description="Compras e próximas faturas aparecerão aqui." icon={<CreditCard className="h-5 w-5" />} size="compact" title="Nenhuma fatura em aberto" />} footer={formatCurrencyFromCents(analytics.upcomingInvoicesTotalInCents)}>
              {analytics.upcomingInvoices.map((invoice) => (
                <Link key={invoice.id} className="block rounded-md px-2 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60" to={`/app/cards/${invoice.cardId}`}>
                  <Row label={invoice.cardName} detail={invoice.daysUntilDue < 0 ? `Vencida ha ${Math.abs(invoice.daysUntilDue)} dia(s)` : `Vence em ${invoice.daysUntilDue} dia(s)`} value={formatCurrencyFromCents(invoice.amountInCents)} />
                </Link>
              ))}
            </CompactList>
            <Card>
              <h2 className="text-base font-semibold">Metas</h2>
              <div className="mt-4 space-y-3">
              {analytics.goalProgress.map((goal) => (
                <div key={goal.id} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900/70">
                  <div className="flex items-center justify-between gap-3">
                    <p className="truncate text-sm font-medium">{goal.name}</p>
                    <span className="text-sm font-semibold">{goal.progressPercent}%</span>
                  </div>
                  <div className="mt-3 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800">
                    <div className="h-2 rounded-full bg-emerald-600" style={{ width: `${goal.progressPercent}%` }} />
                  </div>
                  <p className="mt-2 text-xs text-slate-500">{formatCurrencyFromCents(goal.currentAmountInCents)} de {formatCurrencyFromCents(goal.targetAmountInCents)}</p>
                </div>
              ))}
              {analytics.goalProgress.length === 0 ? <EmptyState action={<Button asChild variant="secondary"><Link to="/app/goals">Criar meta</Link></Button>} className="mt-0" description="Defina um objetivo para acompanhar sua evolução." icon={<Target className="h-5 w-5" />} size="compact" title="Nenhuma meta ativa" /> : null}
              </div>
            </Card>
          </section>
          <Accordion.Root type="single" collapsible>
            <Accordion.Item value="analises" className="rounded-surface border border-border bg-surface shadow-surface">
              <Accordion.Header asChild>
                <h2><Accordion.Trigger className="group flex w-full items-center justify-between gap-4 rounded-surface p-5 text-left font-bold">
                  Análises do período <ChevronDown size={18} className="motion-safe:transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
                </Accordion.Trigger></h2>
              </Accordion.Header>
              <Accordion.Content className="px-3 pb-3">
                <div className="grid gap-4 xl:grid-cols-2">
                  <IncomeExpenseChart incomeInCents={analytics.incomeInCents} expenseInCents={analytics.expenseInCents} />
                  <TrendLineChart title="Evolução financeira" data={analytics.monthlyEvolution} mode="balance" />
                  <CategorySpendingChart items={analytics.categorySpending} />
                  <TrendLineChart title="Gastos no tempo" data={analytics.timeSeries} mode="expenses" />
                </div>
              </Accordion.Content>
            </Accordion.Item>
          </Accordion.Root>
        </div>
      ) : null}
    </>
  );
}

function FinancialRadar({ analytics }: { analytics: FinancialAnalytics }) {
  return (
    <Card className={analytics.alerts.length > 0 ? "border-amber-200 dark:border-amber-900" : undefined}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
          <div><h2 className="text-base font-semibold">Atenção agora</h2><p className="text-xs text-slate-500">Alertas e pendências prioritárias</p></div>
        </div>
        <Badge variant={analytics.alerts.length > 0 ? "warning" : "success"}>{analytics.alerts.length}</Badge>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {analytics.alerts.map((alert) => (
          <div className="rounded-lg border border-slate-100 p-3 dark:border-slate-800" key={alert.id}>
            <div className="flex items-start gap-3">
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${alertClassName(alert.severity)}`}><AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /></span>
              <div><p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{alert.title}</p><p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">{alert.description}</p></div>
            </div>
          </div>
        ))}
        {analytics.alerts.length === 0 ? <div className="rounded-lg bg-emerald-50 px-3 py-4 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300 md:col-span-2 xl:col-span-3">Tudo em ordem neste período.</div> : null}
      </div>
    </Card>
  );
}

function CompactList({ children, empty, footer, title }: { children: ReactNode; empty: ReactNode; footer?: string; title: string }) {
  const hasItems = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {footer ? <span className="text-sm font-semibold">{footer}</span> : null}
      </div>
      <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">{hasItems ? children : empty}</div>
    </Card>
  );
}

function Row({ detail, label, value }: { detail?: string; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-1 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{label}</p>
        {detail ? <p className="text-xs text-slate-500">{detail}</p> : null}
      </div>
      <span className="shrink-0 text-sm font-semibold">{value}</span>
    </div>
  );
}

function alertClassName(severity: "info" | "warning" | "danger") {
  if (severity === "danger") return "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400";
  if (severity === "warning") return "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400";
  return "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-400";
}
