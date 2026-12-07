import { AlertTriangle, BarChart3, FileText, Percent, ReceiptText, TrendingUp } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { EmptyState } from "../components/EmptyState";
import { CategorySpendingChart, IncomeExpenseChart, TrendLineChart } from "../components/FinancialCharts";
import { LoadingState } from "../components/LoadingState";
import { PageHeader } from "../components/PageHeader";
import { PeriodFilter } from "../components/PeriodFilter";
import { StatCard } from "../components/StatCard";
import { Table } from "../components/Table";
import { useAuth } from "../contexts/AuthContext";
import { getDefaultDashboardPeriod, getPeriodAnalytics, resolvePeriod, type DashboardPeriod, type PeriodAnalytics, type PeriodPreset } from "../services/analyticsService";
import { rebuildMonthlySummaries } from "../services/monthlySummariesService";
import { formatDatePtBr, toSaoPauloDateKey } from "../utils/date";
import { getFriendlyFirebaseError } from "../utils/firebaseErrors";
import { formatCurrencyFromCents, formatSignedCurrencyFromCents } from "../utils/money";

const pageSize = 25;
const movementLabels = {
  INCOME: "Receita",
  EXPENSE: "Despesa",
  TRANSFER: "Transferência",
  CARD_PURCHASE: "Compra no cartão",
  CARD_PAYMENT: "Pagamento de fatura",
};

export function ReportsPage() {
  const { user } = useAuth();
  const [period, setPeriod] = useState<DashboardPeriod>(getDefaultDashboardPeriod);
  const [report, setReport] = useState<{ userId: string; period: DashboardPeriod; revision: number; analytics?: PeriodAnalytics; error?: string }>();
  const [revision, setRevision] = useState(0);
  const [tablePage, setTablePage] = useState(0);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileError, setReconcileError] = useState<string>();
  const userId = user?.uid;
  const validPeriod = period.endDate >= period.startDate;

  useEffect(() => {
    if (!userId || !validPeriod) return;
    let active = true;
    const request = { userId, period, revision };
    void getPeriodAnalytics(userId, period, "server").then((analytics) => {
      if (active) setReport({ ...request, analytics });
    }, (reason) => {
      if (active) setReport({ ...request, error: getFriendlyFirebaseError(reason, "Não foi possível carregar os relatórios.") });
    });
    return () => { active = false; };
  }, [period, revision, userId, validPeriod]);

  const currentReport = report?.userId === userId && report?.period === period && report?.revision === revision ? report : undefined;
  const analytics = currentReport?.analytics;
  const error = validPeriod ? currentReport?.error ?? reconcileError : "A data final deve ser igual ou posterior à data inicial.";
  const pageCount = Math.ceil((analytics?.movements.length ?? 0) / pageSize);
  const page = Math.min(tablePage, Math.max(pageCount - 1, 0));

  function handlePresetChange(preset: PeriodPreset) {
    setTablePage(0);
    setReconcileError(undefined);
    setPeriod(resolvePeriod(preset, period.startDate, period.endDate));
  }

  function handleCustomChange(startDate: Date, endDate: Date) {
    setTablePage(0);
    setReconcileError(undefined);
    setPeriod(resolvePeriod("custom", startDate, endDate));
  }

  function exportCsv() {
    if (!analytics) return;
    const rows = [
      ["Data", "Tipo", "Descricao", "Valor"],
      ...analytics.movements.map((transaction) => [
        formatDatePtBr(transaction.date),
        transaction.type,
        transaction.description || "",
        (transaction.amountInCents / 100).toFixed(2).replace(".", ","),
      ]),
    ];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, "\"\"")}"`).join(";")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fincontrol-relatorio-${toSaoPauloDateKey(period.startDate)}-${toSaoPauloDateKey(period.endDate)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function reconcileSummaries() {
    if (!user) return;
    setReconciling(true);
    setReconcileError(undefined);
    try {
      await rebuildMonthlySummaries(user.uid, period.startDate, period.endDate);
      setRevision((value) => value + 1);
    } catch (reason) {
      setReconcileError(getFriendlyFirebaseError(reason, "Não foi possível reconciliar os resumos."));
    } finally {
      setReconciling(false);
    }
  }

  const indicators = analytics ? [
    { label: "Entradas de caixa", value: formatCurrencyFromCents(analytics.incomeInCents), icon: TrendingUp },
    { label: "Saídas de caixa", value: formatCurrencyFromCents(analytics.expenseInCents), detail: "Despesas efetivadas e faturas pagas", icon: ReceiptText },
    { label: "Variação de caixa", value: formatCurrencyFromCents(analytics.resultInCents), icon: BarChart3 },
    { label: "Comprometimento do caixa", value: analytics.incomeCommitmentRate === null ? "-" : `${analytics.incomeCommitmentRate.toFixed(1)}%`, icon: Percent },
    { label: "Consumo no período", value: formatCurrencyFromCents(analytics.consumptionInCents), detail: "Despesas efetivadas e compras no cartão", icon: ReceiptText },
    { label: "Média de gastos", value: formatCurrencyFromCents(analytics.averageExpenseInCents), icon: ReceiptText },
    { label: "Maior gasto", value: formatCurrencyFromCents(analytics.largestExpense?.amountInCents ?? 0), detail: analytics.largestExpense?.description ?? "-", icon: AlertTriangle },
    { label: "Categoria com maior gasto", value: analytics.topExpenseCategory?.name ?? "-", icon: BarChart3 },
    { label: "Economia", value: analytics.savingsRate === null ? "-" : `${analytics.savingsRate.toFixed(1)}%`, icon: Percent },
  ] : [];

  return (
    <>
      <PageHeader
        eyebrow={`${formatDatePtBr(period.startDate)} - ${formatDatePtBr(period.endDate)}`}
        title="Relatórios"
        description="Analise receitas, despesas, categorias e evolucao financeira por periodo."
        action={<div className="flex w-full flex-col gap-3 lg:w-auto lg:flex-row lg:items-start"><PeriodFilter period={period} onPresetChange={handlePresetChange} onCustomChange={handleCustomChange} /><div className="flex gap-2"><Button disabled={reconciling || !analytics} onClick={() => void reconcileSummaries()} variant="secondary">{reconciling ? "Reconciliando..." : "Reconciliar"}</Button><Button disabled={!analytics?.movements.length} onClick={exportCsv} variant="secondary">CSV</Button><Button disabled={!analytics} onClick={() => window.print()} variant="secondary">PDF</Button></div></div>}
      />
      {error ? <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">{error}</div> : null}
      {validPeriod && !currentReport ? <LoadingState label="Carregando relatórios" /> : analytics ? (
        <div className="space-y-5">
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Indicadores de relatorio">
            {indicators.map((indicator) => <StatCard key={indicator.label} {...indicator} />)}
          </section>

          <section className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
            <IncomeExpenseChart incomeInCents={analytics.incomeInCents} expenseInCents={analytics.expenseInCents} />
            <CategorySpendingChart items={analytics.categorySpending} />
          </section>

          <section className="grid gap-4 xl:grid-cols-2">
            <TrendLineChart title="Variação mensal de caixa" data={analytics.monthlyEvolution} mode="balance" />
            <TrendLineChart title="Gastos no tempo" data={analytics.timeSeries} mode="expenses" />
          </section>

          <section className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
            <Card>
              <div className="mb-4 flex items-center gap-2">
                <FileText className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <h2 className="text-base font-semibold">Movimentações do período</h2>
              </div>
              {analytics.movements.length === 0 ? (
                <EmptyState
                  action={period.preset !== "month" ? <Button onClick={() => handlePresetChange("month")} variant="secondary">Ver mês atual</Button> : undefined}
                  className="mt-0"
                  description="Não há movimentações no período selecionado. Ajuste o período para consultar outros dados."
                  icon={<FileText className="h-5 w-5" aria-hidden="true" />}
                  size="compact"
                  title="Nenhum lançamento no período"
                />
              ) : (
                <>
                  <Table>
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
                        <th className="px-3 py-2">Data</th>
                        <th className="px-3 py-2">Tipo</th>
                        <th className="px-3 py-2">Descrição</th>
                        <th className="px-3 py-2">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.movements.slice(page * pageSize, (page + 1) * pageSize).map((movement) => {
                        const isOutflow = movement.type === "EXPENSE" || movement.type === "CARD_PAYMENT";
                        const isIncome = movement.type === "INCOME";
                        return (
                          <tr key={`${movement.type}-${movement.id}`} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                            <td className="px-3 py-3">{formatDatePtBr(movement.date)}</td>
                            <td className="px-3 py-3"><Badge variant={isIncome ? "success" : isOutflow ? "danger" : "neutral"}>{movementLabels[movement.type]}</Badge></td>
                            <td className="px-3 py-3">{movement.description || "-"}</td>
                            <td className="px-3 py-3 font-medium">{formatSignedCurrencyFromCents(movement.amountInCents, isIncome ? "income" : isOutflow ? "expense" : "neutral")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                  {pageCount > 1 ? (
                    <nav aria-label="Páginas das movimentações" className="mt-4 flex flex-wrap items-center justify-between gap-2">
                      <span aria-live="polite" className="text-sm text-muted-foreground">Página {page + 1} de {pageCount}</span>
                      <div className="flex gap-2">
                        <Button variant="secondary" disabled={page === 0} onClick={() => setTablePage(page - 1)}>Anterior</Button>
                        <Button variant="secondary" disabled={page + 1 >= pageCount} onClick={() => setTablePage(page + 1)}>Próxima</Button>
                      </div>
                    </nav>
                  ) : null}
                </>
              )}
            </Card>
            <Card>
              <h2 className="text-base font-semibold">Previsões do período</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between gap-2"><dt>Entradas previstas</dt><dd>{formatCurrencyFromCents(analytics.plannedIncomeInCents)}</dd></div>
                <div className="flex justify-between gap-2"><dt>Saídas previstas</dt><dd>{formatCurrencyFromCents(analytics.plannedExpenseInCents)}</dd></div>
              </dl>
            </Card>
          </section>
        </div>
      ) : null}
    </>
  );
}
