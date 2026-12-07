import { FirebaseError } from "firebase/app";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { firestore } from "../firebase/config";
import type { Account } from "../types/account";
import type { Category } from "../types/category";
import type { CardInvoice, CreditCard } from "../types/creditCard";
import type { Transaction, TransactionType } from "../types/transaction";
import { listAccounts } from "./accountsService";
import { listBudgetsWithUsage } from "./budgetsService";
import { listCards, listInvoices } from "../features/cards";
import { listCardPaymentsInPeriod, listPurchasesInPeriod } from "../features/cards/services/cardsQueriesService";
import { listCategories } from "./categoriesService";
import { listTransactionsInPeriod, type PeriodEventSource } from "./periodEventsService";
import { listRecurringTransactions, materializeDueForecasts } from "./recurringTransactionsService";
import { listOpenTransactions } from "./transactionsService";
import { buildFinancialAlerts, type FinancialAlert } from "../business/alerts";
import { transactionEffectiveDate, transactionStatus } from "../business/transactionLifecycle";
import { monthShortLabel, saoPauloDayRange, startOfDay, toSaoPauloDateKey } from "../utils/date";

export type PeriodPreset = "today" | "week" | "month" | "year" | "custom";

export type DashboardPeriod = {
  preset: PeriodPreset;
  startDate: Date;
  endDate: Date;
};

export type ChartPoint = {
  label: string;
  incomeInCents: number;
  expenseInCents: number;
  balanceInCents: number;
};

export type CategorySpending = {
  categoryId: string;
  name: string;
  color: string;
  amountInCents: number;
};

export type ReportMovement = {
  id: string;
  date: Date;
  type: TransactionType | "CARD_PURCHASE" | "CARD_PAYMENT";
  description?: string;
  amountInCents: number;
  categoryId?: string;
};

export type PeriodAnalytics = {
  categories: Category[];
  movements: ReportMovement[];
  incomeInCents: number;
  expenseInCents: number;
  resultInCents: number;
  consumptionInCents: number;
  plannedIncomeInCents: number;
  plannedExpenseInCents: number;
  averageExpenseInCents: number;
  largestExpense: ReportMovement | null;
  topExpenseCategory: CategorySpending | null;
  savingsRate: number | null;
  incomeCommitmentRate: number | null;
  categorySpending: CategorySpending[];
  timeSeries: ChartPoint[];
  monthlyEvolution: ChartPoint[];
};

export type FinancialAnalytics = PeriodAnalytics & {
  accounts: Account[];
  totalBalanceInCents: number;
  upcomingInvoices: UpcomingInvoice[];
  upcomingInvoicesTotalInCents: number;
  openTransactions: Transaction[];
  alerts: FinancialAlert[];
  goalProgress: GoalProgress[];
};

export type UpcomingInvoice = {
  id: string;
  cardId: string;
  cardName: string;
  amountInCents: number;
  dueDate: Date;
  daysUntilDue: number;
  status: CardInvoice["status"];
};

export type GoalProgress = {
  id: string;
  name: string;
  targetAmountInCents: number;
  currentAmountInCents: number;
  progressPercent: number;
};

type GoalSnapshot = {
  userId: string;
  name?: string;
  targetAmountInCents?: number;
  currentAmountInCents?: number;
  deadline?: Date;
  status?: string;
};

export function getDefaultDashboardPeriod(): DashboardPeriod {
  return resolvePeriod("month");
}

export function resolvePeriod(preset: PeriodPreset, customStart?: Date, customEnd?: Date, now = new Date()): DashboardPeriod {
  const todayKey = toSaoPauloDateKey(now);
  // UTC é usado apenas para aritmética sobre as datas civis, sem depender do fuso do navegador.
  const today = new Date(`${todayKey}T00:00:00Z`);
  const monthStart = `${todayKey.slice(0, 7)}-01`;
  const monthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  let startKey = monthStart;
  let endKey = monthEnd;
  if (preset === "today") {
    startKey = endKey = todayKey;
  } else if (preset === "week") {
    const daysSinceMonday = (today.getUTCDay() + 6) % 7;
    today.setUTCDate(today.getUTCDate() - daysSinceMonday);
    startKey = today.toISOString().slice(0, 10);
    today.setUTCDate(today.getUTCDate() + 6);
    endKey = today.toISOString().slice(0, 10);
  } else if (preset === "year") {
    startKey = `${today.getUTCFullYear()}-01-01`;
    endKey = `${today.getUTCFullYear()}-12-31`;
  } else if (preset === "custom") {
    if (customStart) startKey = toSaoPauloDateKey(customStart);
    if (customEnd) endKey = toSaoPauloDateKey(customEnd);
  }
  return { preset, ...saoPauloDayRange(startKey, endKey) };
}

export async function getPeriodAnalytics(userId: string, period: DashboardPeriod, source: PeriodEventSource = "default"): Promise<PeriodAnalytics> {
  const { startDate, endDate } = period;
  // Os resumos mensais existentes misturam consumo e receitas, omitem pagamentos
  // e podem estar incompletos para legados. Mesmo em um mês inteiro, os eventos
  // dão uma base comum para os gráficos, indicadores e registros exportáveis.
  const [categories, transactions, purchases, payments] = await Promise.all([
    listCategories(userId),
    listTransactionsInPeriod(userId, startDate, endDate, source),
    listPurchasesInPeriod(userId, startDate, endDate, source),
    listCardPaymentsInPeriod(userId, startDate, endDate, source),
  ]);

  const settled = transactions.filter((item) => transactionStatus(item) === "SETTLED")
    .map((item) => ({ ...item, date: transactionEffectiveDate(item) }));
  const planned = transactions.filter((item) => transactionStatus(item) === "PLANNED");
  const income = settled.filter((item) => item.type === "INCOME");
  const expenses = settled.filter((item) => item.type === "EXPENSE");
  const purchaseMovements = purchases.map(({ id, purchaseDate, description, amountInCents, categoryId }) => ({
    id, date: purchaseDate, type: "CARD_PURCHASE" as const, description, amountInCents, categoryId,
  }));
  const paymentMovements = payments.map(({ id, paidAt, amountInCents }) => ({
    id, date: paidAt, type: "CARD_PAYMENT" as const, description: "Pagamento de fatura", amountInCents,
  }));

  // Caixa usa a baixa, incluindo pagamentos de fatura. Transferências próprias
  // aparecem no histórico, mas sua saída e entrada se anulam no caixa consolidado.
  // Consumo usa despesas efetivadas e compras pelo valor integral na data da compra.
  // Assim, o pagamento da fatura não volta a compor gastos, categorias ou média.
  const cashExpenses = [...expenses, ...paymentMovements];
  const consumption = [...expenses, ...purchaseMovements];
  const incomeInCents = sumAmounts(income);
  const expenseInCents = sumAmounts(cashExpenses);
  const consumptionInCents = sumAmounts(consumption);
  const resultInCents = incomeInCents - expenseInCents;
  const categorySpending = buildCategorySpending(consumption, categories);
  const largestExpense = consumption.reduce<ReportMovement | null>((largest, item) => !largest || item.amountInCents > largest.amountInCents ? item : largest, null);
  const movements = [...settled, ...purchaseMovements, ...paymentMovements].sort((left, right) =>
    right.date.getTime() - left.date.getTime() || right.id.localeCompare(left.id) || left.type.localeCompare(right.type));

  return {
    categories,
    movements,
    incomeInCents,
    expenseInCents,
    resultInCents,
    consumptionInCents,
    plannedIncomeInCents: sumAmounts(planned.filter((item) => item.type === "INCOME")),
    plannedExpenseInCents: sumAmounts(planned.filter((item) => item.type === "EXPENSE")),
    averageExpenseInCents: consumption.length ? Math.round(consumptionInCents / consumption.length) : 0,
    largestExpense,
    topExpenseCategory: categorySpending[0] ?? null,
    savingsRate: incomeInCents > 0 ? (resultInCents / incomeInCents) * 100 : null,
    incomeCommitmentRate: incomeInCents > 0 ? (expenseInCents / incomeInCents) * 100 : null,
    categorySpending,
    timeSeries: buildTimeSeries([], consumption, period.preset === "year"),
    monthlyEvolution: buildTimeSeries(income, cashExpenses, true),
  };
}

export async function getFinancialAnalytics(userId: string, period: DashboardPeriod): Promise<FinancialAnalytics> {
  let recurrences = await safeListRecurringTransactions(userId);
  if (await materializeDueForecasts(userId, recurrences)) recurrences = await safeListRecurringTransactions(userId);
  const [analytics, accounts, budgets, goals, cards, invoices, openTransactions] = await Promise.all([
    getPeriodAnalytics(userId, period),
    listAccounts(userId),
    listBudgetsWithUsage(userId),
    listGoalSnapshots(userId),
    listCards(userId),
    listInvoices(userId),
    listOpenTransactions(userId),
  ]);
  const activeAccounts = accounts.filter((account) => account.status === "ACTIVE");
  const upcomingInvoices = buildUpcomingInvoices(invoices, cards);
  return {
    ...analytics,
    accounts,
    totalBalanceInCents: activeAccounts.reduce((total, account) => total + account.currentBalanceInCents, 0),
    upcomingInvoices,
    upcomingInvoicesTotalInCents: upcomingInvoices.reduce((total, invoice) => total + invoice.amountInCents, 0),
    openTransactions,
    alerts: buildFinancialAlerts({
      accounts: activeAccounts,
      budgets,
      categorySpending: analytics.categorySpending,
      expenseInCents: analytics.consumptionInCents,
      incomeInCents: analytics.incomeInCents,
      invoices: invoices.map((invoice) => ({ ...invoice, cardName: cards.find((card) => card.id === invoice.cardId)?.name })),
      recurrences,
      goals,
      largestExpense: analytics.largestExpense,
    }),
    goalProgress: buildGoalProgress(goals),
  };
}

async function safeListRecurringTransactions(userId: string) {
  try {
    return await listRecurringTransactions(userId);
  } catch (error) {
    if (isOptionalAnalyticsQueryUnavailable(error)) return [];
    throw error;
  }
}

export function isOptionalAnalyticsQueryUnavailable(error: unknown) {
  if (!(error instanceof FirebaseError)) return false;
  const code = error.code.replace("firestore/", "");
  return code === "permission-denied" || code === "failed-precondition";
}

async function listGoalSnapshots(userId: string) {
  const snapshot = await getDocs(query(collection(firestore, "goals"), where("userId", "==", userId), limit(50)));
  return snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as GoalSnapshot) }));
}

function sumAmounts(items: Pick<ReportMovement, "amountInCents">[]) {
  return items.reduce((total, item) => total + item.amountInCents, 0);
}

function buildCategorySpending(expenses: ReportMovement[], categories: Category[]) {
  const byCategory = new Map<string, CategorySpending>();
  for (const transaction of expenses) {
    const categoryId = transaction.categoryId ?? "uncategorized";
    const category = categories.find((item) => item.id === categoryId);
    const existing = byCategory.get(categoryId);
    byCategory.set(categoryId, {
      categoryId,
      name: category?.name ?? "Sem categoria",
      color: category?.color ?? "#64748b",
      amountInCents: (existing?.amountInCents ?? 0) + transaction.amountInCents,
    });
  }
  return Array.from(byCategory.values()).sort((left, right) => right.amountInCents - left.amountInCents);
}

function buildUpcomingInvoices(invoices: CardInvoice[], cards: CreditCard[]) {
  const today = startOfDay(new Date());
  return invoices
    .filter((invoice) => invoice.status !== "PAID" && invoice.totalInCents > invoice.paidInCents)
    .map((invoice) => {
      const card = cards.find((item) => item.id === invoice.cardId);
      return {
        id: invoice.id,
        cardId: invoice.cardId,
        cardName: card?.name ?? "Cartao",
        amountInCents: invoice.totalInCents - invoice.paidInCents,
        dueDate: invoice.dueDate,
        daysUntilDue: Math.ceil((startOfDay(invoice.dueDate).getTime() - today.getTime()) / 86400000),
        status: invoice.status,
      };
    })
    .sort((left, right) => left.dueDate.getTime() - right.dueDate.getTime())
    .slice(0, 5);
}

type DatedAmount = Pick<ReportMovement, "date" | "amountInCents">;

function buildTimeSeries(income: DatedAmount[], expenses: DatedAmount[], useMonth: boolean) {
  const points = new Map<string, ChartPoint>();
  function add({ date, amountInCents }: DatedAmount, kind: "incomeInCents" | "expenseInCents") {
    const day = toSaoPauloDateKey(date);
    const key = useMonth ? day.slice(0, 7) : day;
    const label = useMonth ? `${monthShortLabel(date)}/${day.slice(2, 4)}` : `${day.slice(8)}/${day.slice(5, 7)}`;
    const point = points.get(key) ?? { label, incomeInCents: 0, expenseInCents: 0, balanceInCents: 0 };
    point[kind] += amountInCents;
    point.balanceInCents = point.incomeInCents - point.expenseInCents;
    points.set(key, point);
  }
  for (const item of income) add(item, "incomeInCents");
  for (const item of expenses) add(item, "expenseInCents");
  return Array.from(points.entries()).sort(([left], [right]) => left.localeCompare(right)).map(([, point]) => point);
}

function buildGoalProgress(goals: Array<GoalSnapshot & { id: string }>): GoalProgress[] {
  return goals
    .filter((goal) => goal.status !== "ARCHIVED" && (goal.targetAmountInCents ?? 0) > 0)
    .map((goal) => {
      const targetAmountInCents = goal.targetAmountInCents ?? 0;
      const currentAmountInCents = goal.currentAmountInCents ?? 0;
      return {
        id: goal.id,
        name: goal.name ?? "Meta",
        targetAmountInCents,
        currentAmountInCents,
        progressPercent: Math.min(100, Math.round((currentAmountInCents / targetAmountInCents) * 100)),
      };
    })
    .sort((left, right) => right.progressPercent - left.progressPercent)
    .slice(0, 5);
}
