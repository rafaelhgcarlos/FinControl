import { FirebaseError } from "firebase/app";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { firestore } from "../firebase/config";
import type { Account } from "../types/account";
import type { Category } from "../types/category";
import type { CardInvoice, CardPurchase, CreditCard } from "../types/creditCard";
import type { MonthlySummary } from "../types/monthlySummary";
import type { Transaction } from "../types/transaction";
import { listAccounts } from "./accountsService";
import { listBudgetsWithUsage } from "./budgetsService";
import { listCards, listInvoices } from "../features/cards";
import { listPurchasesInPeriod } from "../features/cards/services/cardsQueriesService";
import { listCategories } from "./categoriesService";
import { listMonthlySummaries } from "./monthlySummariesService";
import { listRecurringTransactions, materializeDueForecasts } from "./recurringTransactionsService";
import { listOpenTransactions, listSettledTransactionsInPeriod } from "./transactionsService";
import { buildFinancialAlerts, type FinancialAlert } from "../business/alerts";
import { endOfMonth, endOfWeek, endOfYear, monthKey, monthShortLabel, startOfDay, startOfMonth, startOfWeek, startOfYear, toSaoPauloDateKey } from "../utils/date";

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

export type FinancialAnalytics = {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  totalBalanceInCents: number;
  incomeInCents: number;
  expenseInCents: number;
  resultInCents: number;
  averageExpenseInCents: number;
  largestExpense: Transaction | null;
  topExpenseCategory: CategorySpending | null;
  savingsRate: number | null;
  incomeCommitmentRate: number | null;
  categorySpending: CategorySpending[];
  upcomingInvoices: UpcomingInvoice[];
  upcomingInvoicesTotalInCents: number;
  timeSeries: ChartPoint[];
  monthlyEvolution: ChartPoint[];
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

export function resolvePeriod(preset: PeriodPreset, customStart?: Date, customEnd?: Date): DashboardPeriod {
  const today = new Date(`${toSaoPauloDateKey(new Date())}T12:00:00`);
  const start = (key: string) => new Date(`${key}T00:00:00-03:00`);
  const end = (key: string) => new Date(`${key}T23:59:59.999-03:00`);
  const localKey = (date: Date) => `${monthKey(date)}-${String(date.getDate()).padStart(2, "0")}`;
  if (preset === "today") return { preset, startDate: start(localKey(today)), endDate: end(localKey(today)) };
  if (preset === "week") return { preset, startDate: start(localKey(startOfWeek(today))), endDate: end(localKey(endOfWeek(today))) };
  if (preset === "year") return { preset, startDate: start(localKey(startOfYear(today))), endDate: end(localKey(endOfYear(today))) };
  if (preset === "custom") {
    return {
      preset,
      startDate: start(customStart ? toSaoPauloDateKey(customStart) : localKey(startOfMonth(today))),
      endDate: end(customEnd ? toSaoPauloDateKey(customEnd) : localKey(endOfMonth(today))),
    };
  }
  return { preset: "month", startDate: start(localKey(startOfMonth(today))), endDate: end(localKey(endOfMonth(today))) };
}

export async function getFinancialAnalytics(userId: string, period: DashboardPeriod): Promise<FinancialAnalytics> {
  let recurrences = await safeListRecurringTransactions(userId);
  if (await materializeDueForecasts(userId, recurrences)) recurrences = await safeListRecurringTransactions(userId);
  const year = toSaoPauloDateKey(period.endDate).slice(0, 4);
  const [accounts, categories, transactions, budgets, goals, cards, invoices, cardPurchases, yearSummaries, openTransactions] = await Promise.all([
    listAccounts(userId),
    listCategories(userId),
    listSettledTransactionsInPeriod(userId, period.startDate, period.endDate),
    listBudgetSnapshots(userId),
    listGoalSnapshots(userId),
    listCards(userId),
    listInvoices(userId),
    listPurchasesInPeriod(userId, period.startDate, period.endDate),
    safeListMonthlySummaries(userId, `${year}-01`, `${year}-12`),
    listOpenTransactions(userId),
  ]);

  const activeAccounts = accounts.filter((account) => account.status === "ACTIVE");
  const incomeInCents = sumTransactions(transactions, "INCOME");
  const expenseTransactions = transactions.filter((transaction) => transaction.type === "EXPENSE");
  const cardExpenseInCents = cardPurchases.reduce((total, purchase) => total + purchase.amountInCents, 0);
  const expenseInCents = sumTransactions(expenseTransactions, "EXPENSE") + cardExpenseInCents;
  const expenseCount = expenseTransactions.length + cardPurchases.length;
  const resultInCents = incomeInCents - expenseInCents;
  const categorySpending = buildCategorySpending(expenseTransactions, categories, cardPurchases);
  const topExpenseCategory = categorySpending[0] ?? null;
  const upcomingInvoices = buildUpcomingInvoices(invoices, cards);
  const largestExpense = expenseTransactions.reduce<Transaction | null>((largest, transaction) => !largest || transaction.amountInCents > largest.amountInCents ? transaction : largest, null);

  return {
    accounts,
    categories,
    transactions,
    totalBalanceInCents: activeAccounts.reduce((total, account) => total + account.currentBalanceInCents, 0),
    incomeInCents,
    expenseInCents,
    resultInCents,
    averageExpenseInCents: expenseCount ? Math.round(expenseInCents / expenseCount) : 0,
    largestExpense,
    topExpenseCategory,
    savingsRate: incomeInCents > 0 ? (resultInCents / incomeInCents) * 100 : null,
    incomeCommitmentRate: incomeInCents > 0 ? (expenseInCents / incomeInCents) * 100 : null,
    categorySpending,
    upcomingInvoices,
    upcomingInvoicesTotalInCents: upcomingInvoices.reduce((total, invoice) => total + invoice.amountInCents, 0),
    timeSeries: buildTimeSeries([
      ...transactions,
      ...cardPurchases.map((purchase) => ({ date: purchase.purchaseDate, amountInCents: purchase.amountInCents, type: "EXPENSE" as const })),
    ], period),
    monthlyEvolution: buildMonthlyEvolutionFromSummaries(yearSummaries),
    openTransactions,
    alerts: buildFinancialAlerts({
      accounts: activeAccounts,
      budgets,
      categorySpending,
      expenseInCents,
      incomeInCents,
      invoices: invoices.map((invoice) => ({ ...invoice, cardName: cards.find((card) => card.id === invoice.cardId)?.name })),
      recurrences,
      goals,
      largestExpense,
    }),
    goalProgress: buildGoalProgress(goals),
  };
}

async function safeListMonthlySummaries(userId: string, startMonthKey: string, endMonthKey: string) {
  try {
    return await listMonthlySummaries(userId, startMonthKey, endMonthKey);
  } catch (error) {
    if (isOptionalAnalyticsQueryUnavailable(error)) return [];
    throw error;
  }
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

async function listBudgetSnapshots(userId: string) {
  return listBudgetsWithUsage(userId);
}

async function listGoalSnapshots(userId: string) {
  const snapshot = await getDocs(query(collection(firestore, "goals"), where("userId", "==", userId), limit(50)));
  return snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as GoalSnapshot) }));
}

function sumTransactions(transactions: Transaction[], type: "INCOME" | "EXPENSE") {
  return transactions.filter((transaction) => transaction.type === type).reduce((total, transaction) => total + transaction.amountInCents, 0);
}

function buildCategorySpending(expenses: Transaction[], categories: Category[], cardPurchases: CardPurchase[] = []) {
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
  for (const purchase of cardPurchases) {
    const categoryId = purchase.categoryId ?? "uncategorized";
    const category = categories.find((item) => item.id === categoryId);
    const existing = byCategory.get(categoryId);
    byCategory.set(categoryId, {
      categoryId,
      name: category?.name ?? "Sem categoria",
      color: category?.color ?? "#64748b",
      amountInCents: (existing?.amountInCents ?? 0) + purchase.amountInCents,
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

function buildTimeSeries(transactions: Pick<Transaction, "date" | "amountInCents" | "type">[], period: DashboardPeriod) {
  const points = new Map<string, ChartPoint>();
  const useMonth = period.preset === "year";
  for (const transaction of transactions) {
    if (transaction.type === "TRANSFER") continue;
    const day = toSaoPauloDateKey(transaction.date);
    const key = useMonth ? day.slice(0, 7) : day;
    const label = useMonth ? monthShortLabel(transaction.date) : `${day.slice(8)}/${day.slice(5, 7)}`;
    const point = points.get(key) ?? { label, incomeInCents: 0, expenseInCents: 0, balanceInCents: 0 };
    if (transaction.type === "INCOME") point.incomeInCents += transaction.amountInCents;
    if (transaction.type === "EXPENSE") point.expenseInCents += transaction.amountInCents;
    point.balanceInCents += transaction.type === "INCOME" ? transaction.amountInCents : transaction.type === "EXPENSE" ? -transaction.amountInCents : 0;
    points.set(key, point);
  }
  return Array.from(points.entries()).sort(([left], [right]) => left.localeCompare(right)).map(([, point]) => point);
}

function buildMonthlyEvolutionFromSummaries(summaries: MonthlySummary[]) {
  if (summaries.length === 0) return [];
  return summaries.map((summary) => ({
    label: summary.monthKey.slice(5),
    incomeInCents: summary.incomeInCents,
    expenseInCents: summary.expenseInCents,
    balanceInCents: summary.incomeInCents - summary.expenseInCents,
  }));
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
