/**
 * @vitest-environment node
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  runTransaction,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from "firebase/firestore";
import { changeTransactionStatus, createTransaction, deleteTransaction, updateTransaction } from "../services/transactionsService";
import { buildRecurringOccurrenceId, processDueRecurringTransactions } from "../services/recurringTransactionsService";
import { transactionSituation } from "../business/transactionLifecycle";
import { rebuildMonthlySummaries } from "../services/monthlySummariesService";
import { calculateAccountBalance } from "../services/accountsService";
import { confirmLegacyReview, loadLegacyReview, prepareLegacyReview, previewLegacyReview } from "../services/legacyReviewService";
import { getPeriodAnalytics, resolvePeriod } from "../services/analyticsService";
import { createCardPurchase, listInstallments, listInvoices } from "../features/cards/services/cardsService";
import { payInvoice, reverseCardPayment } from "../features/cards/services/cardPaymentsService";
import { listCardPaymentsInPeriod } from "../features/cards/services/cardsQueriesService";
import { saveInvoicePaymentPlan } from "../features/cards/services/invoicePaymentPlansService";
import { listCalendarEvents, saoPauloMonthRange } from "../services/calendarService";
import type { Account } from "../types/account";
import type { Category } from "../types/category";
import type { CreditCard } from "../types/creditCard";
import type { RecurringTransaction } from "../types/recurringTransaction";

const testFirestore = vi.hoisted(() => ({ db: undefined as Firestore | undefined }));
vi.mock("./config", () => ({ get firestore() { return testFirestore.db; } }));

const projectId = "fincontrol-rules-test";
const userA = "user-a";
const userB = "user-b";
const now = Timestamp.fromDate(new Date("2026-08-14T12:00:00.000Z"));

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: readFileSync("firestore.rules", "utf8"),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

function authedDb(uid: string) {
  return testEnv.authenticatedContext(uid).firestore() as unknown as Firestore;
}

function accountData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    name: "Conta corrente",
    type: "CHECKING",
    initialBalanceInCents: 125000,
    currentBalanceInCents: 125000,
    institution: "Banco",
    color: "#059669",
    icon: "Landmark",
    status: "ACTIVE",
  };
}

function categoryData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    name: "Alimentacao",
    type: "EXPENSE",
    icon: "Tag",
    color: "#2563eb",
    status: "ACTIVE",
    isDefault: false,
  };
}

function transactionData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    description: "Mercado",
    amountInCents: 3290,
    date: now,
    type: "EXPENSE",
    accountId: "account-a",
    categoryId: "category-a",
  };
}

it("consolida faturas de fevereiro, reserva, paga e estorna uma única vez", async () => {
  const db = authedDb(userA);
  testFirestore.db = db;
  const cardA = { ...cardData(userA), name: "Principal", limitInCents: 210000, closingDay: 10, dueDay: 20, status: "ACTIVE" as const };
  const cardB = { ...cardData(userA), name: "Secundário", closingDay: 25, dueDay: 31, status: "ACTIVE" as const };
  const receivingDate = Timestamp.fromDate(new Date("2027-02-15T12:00:00-03:00"));
  const accountRef = doc(db, "accounts", "account-a");
  await Promise.all([
    setDoc(accountRef, { ...accountData(), initialBalanceInCents: 100000, currentBalanceInCents: 100000 }),
    setDoc(doc(db, "categories", "category-a"), categoryData()),
    setDoc(doc(db, "categories", "category-income"), { ...categoryData(), type: "INCOME" }),
    setDoc(doc(db, "cards", "principal"), cardA),
    setDoc(doc(db, "cards", "secundario"), cardB),
  ]);
  await setDoc(doc(db, "transactions", "income"), {
    ...transactionData(), type: "INCOME", categoryId: "category-income", amountInCents: 50000,
    description: "Recebimento de fevereiro", date: receivingDate, plannedDate: receivingDate, effectiveDate: null, status: "PLANNED",
  });
  const cards: CreditCard[] = [
    { ...cardA, id: "principal", createdAt: now.toDate(), updatedAt: now.toDate() },
    { ...cardB, id: "secundario", createdAt: now.toDate(), updatedAt: now.toDate() },
  ];
  const categories: Category[] = [{ ...categoryData(), id: "category-a", createdAt: now.toDate(), updatedAt: now.toDate(), type: "EXPENSE", status: "ACTIVE" }];
  async function purchase(id: string, amountInCents: number, start: string, installmentsCount = 1, cardId = "principal") {
    const date = new Date(start);
    await createCardPurchase(userA, {
      cardId, categoryId: "category-a", description: id, amountInCents, purchaseDate: date,
      firstInstallmentDate: date, installmentsCount, idempotencyKey: id,
    }, cards, categories);
  }
  await purchase("curso", 180000, "2027-01-05T12:00:00-03:00", 6);
  await purchase("livros", 10000, "2027-02-03T12:00:00-03:00");
  await purchase("mercado", 20000, "2027-02-04T12:00:00-03:00");
  await purchase("cinema", 5000, "2027-02-04T12:00:00-03:00", 1, "secundario");

  const invoiceId = "principal_2027-02";
  const invoiceRef = doc(db, "cardInvoices", invoiceId);
  const { startDate, endDate } = saoPauloMonthRange(2027, 1);
  async function commitments() {
    return (await listCalendarEvents(userA, startDate, endDate)).filter((item) => item.kind === "INVOICE");
  }
  async function expectAmounts(balance: number, paid: number, open: number) {
    expect((await getDoc(accountRef)).data()?.currentBalanceInCents).toBe(balance);
    expect((await getDoc(invoiceRef)).data()?.paidInCents).toBe(paid);
    expect((await commitments()).find((item) => item.invoiceId === invoiceId)?.amountInCents).toBe(open || undefined);
  }

  expect(await commitments()).toMatchObject([
    { title: "Principal", dateKey: "2027-02-20", amountInCents: 60000, invoiceId },
    { title: "Secundário", dateKey: "2027-02-28", amountInCents: 5000 },
  ]);
  const installments = await listInstallments(userA, "principal");
  expect(installments.filter((item) => item.invoiceId === invoiceId).map(({ amountInCents }) => amountInCents).sort()).toEqual([10000, 20000, 30000]);
  const course = installments.filter(({ description }) => description === "curso");
  expect(course.map(({ invoiceId }) => invoiceId)).toEqual(["principal_2027-01", "principal_2027-02", "principal_2027-03", "principal_2027-04", "principal_2027-05", "principal_2027-06"]);
  expect(course[1]).toMatchObject({ installmentNumber: 2, installmentsCount: 6 });

  await saveInvoicePaymentPlan(userA, invoiceId, { incomeTransactionId: "income", amountInCents: 20000 });
  await expectAmounts(100000, 0, 60000);
  expect(await commitments()).toHaveLength(2);
  expect((await commitments())[0]).toMatchObject({ dateKey: "2027-02-20", reservation: { date: receivingDate.toDate(), amountInCents: 20000 } });
  expect((await getDocs(query(collection(db, "cardPayments"), where("userId", "==", userA)))).size).toBe(0);

  const request = { operationId: "agenda-partial", invoiceId, accountId: "account-a", amountInCents: 20000 };
  expect(await Promise.all([payInvoice(userA, request), payInvoice(userA, request)])).toEqual(["paid", "paid"]);
  await expectAmounts(80000, 20000, 40000);
  expect((await commitments())[0].reservation?.amountInCents).toBe(0);
  expect(await payInvoice(userA, request)).toBe("paid");
  await expectAmounts(80000, 20000, 40000);
  const paymentRef = doc(db, "cardPayments", `invoice-payment_${request.operationId}`);
  await assertFails(deleteDoc(paymentRef));
  const payment = (await getDoc(paymentRef)).data();
  expect(payment).toMatchObject({ userId: userA, cardId: "principal", invoiceId, accountId: "account-a", amountInCents: 20000 });
  await assertFails(updateDoc(paymentRef, { reversedAt: now, updatedAt: now }));
  await assertFails(getDoc(doc(authedDb(userB), "cardPayments", paymentRef.id)));

  const cardRef = doc(db, "cards", "principal");
  expect((await getDoc(cardRef)).data()?.committedLimitInCents).toBe(190000);
  await purchase("limite-liberado", 20000, "2027-08-04T12:00:00-03:00");
  await assertFails(updateDoc(cardRef, { committedLimitInCents: 230000, updatedAt: now }));
  expect((await Promise.all([reverseCardPayment(userA, paymentRef.id), reverseCardPayment(userA, paymentRef.id)])).sort()).toEqual([false, true]);
  expect((await getDoc(cardRef)).data()?.committedLimitInCents).toBe(230000);
  expect(await payInvoice(userA, request)).toBe("reversed");
  await expectAmounts(100000, 0, 60000);
  expect((await commitments())[0].reservation?.amountInCents).toBe(20000);
  expect((await getDoc(paymentRef)).data()).toMatchObject({ ...payment, reversedAt: expect.any(Timestamp), updatedAt: expect.any(Timestamp) });
  await assertFails(deleteDoc(paymentRef));
  expect(await listCardPaymentsInPeriod(userA, new Date("2000-01-01T00:00:00Z"), new Date("2099-01-01T00:00:00Z"), "server")).toEqual([]);

  await saveInvoicePaymentPlan(userA, invoiceId, null);
  expect((await getDoc(invoiceRef)).data()?.paymentPlan).toBeUndefined();
  expect((await commitments())[0]).toMatchObject({ dateKey: "2027-02-20" });
  const full = { ...request, operationId: "agenda-full", amountInCents: 60000 };
  expect(await payInvoice(userA, full)).toBe("paid");
  expect(await payInvoice(userA, full)).toBe("paid");
  await expectAmounts(40000, 60000, 0);
  expect((await listInvoices(userA, "principal")).find(({ id }) => id === invoiceId)?.status).toBe("PAID");
}, 35000);

describe("relatórios por período", () => {
  const start = new Date("2026-01-28T12:00:00-03:00");
  const end = new Date("2026-02-03T12:00:00-03:00");
  const period = resolvePeriod("custom", start, end);
  const at = (instant: string) => Timestamp.fromDate(new Date(instant));

  beforeEach(async () => {
    const db = authedDb(userA);
    testFirestore.db = db;
    await setDoc(doc(db, "categories", "category-a"), categoryData());
  });

  it("soma apenas a parte selecionada de janeiro e fevereiro, mesmo com resumos mensais", async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const batch = writeBatch(db);
      const records = [
        { id: "jan27", type: "INCOME", amountInCents: 90000, date: at("2026-01-28T02:59:59.999Z") },
        { id: "jan31", type: "INCOME", amountInCents: 100000, date: at("2026-02-01T02:59:59.999Z") },
        { id: "feb01", type: "EXPENSE", amountInCents: 20000, date: at("2026-02-01T03:00:00Z") },
        { id: "feb04", type: "EXPENSE", amountInCents: 40000, date: at("2026-02-04T03:00:00Z") },
      ];
      for (const { id, ...record } of records) batch.set(doc(db, "transactions", id), { ...transactionData(), ...record });
      for (const month of ["2026-01", "2026-02"]) {
        batch.set(doc(db, "monthlySummaries", `${userA}_${month}`), {
          userId: userA, monthKey: month, createdAt: now, updatedAt: now,
          incomeInCents: 999999, expenseInCents: 999999, transactionCount: 99, categorySpending: {},
        });
      }
      await batch.commit();
    });

    const result = await getPeriodAnalytics(userA, period, "server");
    expect(result).toMatchObject({ incomeInCents: 100000, expenseInCents: 20000, resultInCents: 80000, consumptionInCents: 20000 });
    expect(result.movements.map(({ id }) => id)).toEqual(["feb01", "jan31"]);
    expect(result.monthlyEvolution.map(({ balanceInCents }) => balanceInCents)).toEqual([100000, -20000]);

    const january = resolvePeriod("month", undefined, undefined, start);
    expect(await getPeriodAnalytics(userA, january, "server")).toMatchObject({
      incomeInCents: 190000, expenseInCents: 0, resultInCents: 190000,
    });
  });

  it("separa caixa, consumo e previsões nos limites civis da consulta", async () => {
    const first = at("2026-01-28T03:00:00Z");
    const last = new Timestamp(at("2026-02-04T02:59:59Z").seconds, 999999000);
    const purchaseDate = at("2026-02-01T02:59:59.000Z");
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const batch = writeBatch(db);
      const original = transactionData();
      batch.set(doc(db, "transactions", "effective"), {
        ...original, type: "INCOME", amountInCents: 100000, date: first, status: "SETTLED",
        effectiveDate: first, plannedDate: at("2026-01-20T12:00:00Z"),
      });
      batch.set(doc(db, "transactions", "expense"), { ...original, date: first, amountInCents: 12000 });
      batch.set(doc(db, "transactions", "transfer"), {
        ...original, date: first, amountInCents: 73000, type: "TRANSFER", destinationAccountId: "account-b", categoryId: null,
      });
      batch.set(doc(db, "transactions", "planned"), {
        ...original, date: last, amountInCents: 7700, status: "PLANNED", plannedDate: last, effectiveDate: null,
      });
      batch.set(doc(db, "transactions", "canceled"), {
        ...original, date: last, amountInCents: 35000, status: "CANCELED", plannedDate: last, effectiveDate: null,
      });
      batch.set(doc(db, "cardPurchases", "purchase"), {
        userId: userA, createdAt: now, updatedAt: now, cardId: "card", categoryId: "category-a",
        amountInCents: 30000, purchaseDate, description: "Compra parcelada", installmentsCount: 3,
        firstInstallmentDate: purchaseDate, idempotencyKey: "purchase",
      });
      batch.set(doc(db, "cardPayments", "payment"), {
        userId: userA, createdAt: now, updatedAt: now, cardId: "card", invoiceId: "invoice", accountId: "account-a",
        amountInCents: 18000, paidAt: last,
      });
      await batch.commit();
    });

    const result = await getPeriodAnalytics(userA, period, "server");
    expect(result).toMatchObject({
      incomeInCents: 100000, expenseInCents: 30000, resultInCents: 70000,
      consumptionInCents: 42000, averageExpenseInCents: 21000, plannedIncomeInCents: 0, plannedExpenseInCents: 7700,
      largestExpense: { id: "purchase", amountInCents: 30000 }, topExpenseCategory: { categoryId: "category-a", amountInCents: 42000 },
    });
    expect(result.monthlyEvolution.map(({ incomeInCents, expenseInCents }) => [incomeInCents, expenseInCents])).toEqual([[100000, 12000], [0, 18000]]);
    expect(result.timeSeries.map(({ label, expenseInCents }) => [label, expenseInCents])).toEqual([["28/01", 12000], ["31/01", 30000]]);
    expect(result.movements.map(({ id }) => id)).toEqual(["payment", "purchase", "transfer", "expense", "effective"]);

    await rebuildMonthlySummaries(userA, period.startDate, period.endDate);
    const db = testFirestore.db as Firestore;
    expect((await getDoc(doc(db, "monthlySummaries", `${userA}_2026-01`))).data()).toMatchObject({
      incomeInCents: 100000, expenseInCents: 42000, categorySpending: { "category-a": 42000 }, transactionCount: 4,
    });
    expect((await getDoc(doc(db, "monthlySummaries", `${userA}_2026-02`))).exists()).toBe(false);
  });
});

describe("ciclo de vida dos lançamentos", () => {
  const april = new Date("2026-04-30T12:00:00-03:00");
  const may = new Date("2026-05-02T12:00:00-03:00");
  const june = new Date("2026-06-02T12:00:00-03:00");
  const expense = { amountInCents: 12000, type: "EXPENSE", status: "PLANNED", accountId: "account-a", categoryId: "category-a", date: april } as const;
  const accounts = ["account-a", "account-reserve"].map((id) => ({
    ...accountData(), id, createdAt: now.toDate(), updatedAt: now.toDate(), type: "CHECKING", status: "ACTIVE",
  } satisfies Account));
  const categories = [ { ...categoryData(), id: "category-a", createdAt: now.toDate(), updatedAt: now.toDate(), type: "EXPENSE", status: "ACTIVE" },
    { ...categoryData(), id: "category-income", createdAt: now.toDate(), updatedAt: now.toDate(), type: "INCOME", status: "ACTIVE" } ] satisfies Category[];

  function balance(db: Firestore, id = "account-a") {
    return getDoc(doc(db, "accounts", id)).then((snapshot) => snapshot.data()?.currentBalanceInCents);
  }

  function summary(db: Firestore, month: string) {
    return getDoc(doc(db, "monthlySummaries", `${userA}_${month}`)).then((snapshot) => snapshot.data());
  }

  let db: Firestore;

  beforeEach(async () => {
    db = authedDb(userA);
    testFirestore.db = db;
    await Promise.all([
      setDoc(doc(db, "accounts", "account-a"), { ...accountData(), initialBalanceInCents: 50000, currentBalanceInCents: 50000 }),
      setDoc(doc(db, "accounts", "account-reserve"), { ...accountData(), initialBalanceInCents: 0, currentBalanceInCents: 0 }),
      setDoc(doc(db, "categories", "category-a"), categoryData()),
      setDoc(doc(db, "categories", "category-income"), { ...categoryData(), type: "INCOME" }),
    ]);
  });

  it("efetiva a mesma previsão uma vez em dois clientes e usa o mês da baixa", async () => {
    const id = await createTransaction(userA, expense, accounts, categories);
    const ref = doc(db, "transactions", id);
    expect(await balance(db)).toBe(50000);
    expect(await summary(db, "2026-04")).toBeUndefined();
    const results = await Promise.all([
      changeTransactionStatus(userA, id, "confirm", may, db),
      changeTransactionStatus(userA, id, "confirm", may, authedDb(userA)),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(await balance(db)).toBe(38000);
    expect((await getDoc(ref)).data()).toMatchObject({
      status: "SETTLED", plannedDate: Timestamp.fromDate(april), effectiveDate: Timestamp.fromDate(may), date: Timestamp.fromDate(may),
    });
    expect(await summary(db, "2026-05")).toMatchObject({ expenseInCents: 12000, categorySpending: { "category-a": 12000 } });
    await assertFails(changeTransactionStatus(userB, id, "reverse", may, authedDb(userB)));
  }, 15000);

  it("mantém receita atrasada em aberto e permite cancelar previsão sem alterar o saldo", async () => {
    const income = { ...expense, type: "INCOME", categoryId: "category-income" } as const;
    const id = await createTransaction(userA, income, accounts, categories);
    const canceledId = await createTransaction(userA, expense, accounts, categories);
    expect(transactionSituation({ ...income, plannedDate: april }, may)).toBe("OVERDUE");
    expect(await changeTransactionStatus(userA, canceledId, "cancel", may)).toBe(true);
    expect(await changeTransactionStatus(userA, canceledId, "confirm", may)).toBe(false);
    expect(await balance(db)).toBe(50000);
    await changeTransactionStatus(userA, id, "confirm", may);
    expect(await balance(db)).toBe(62000);
    expect(await summary(db, "2026-05")).toMatchObject({ incomeInCents: 12000, expenseInCents: 0 });
    expect(await summary(db, "2026-04")).toBeUndefined();
  });

  it("efetiva e reverte os dois lados de uma transferência juntos", async () => {
    const transfer = { ...expense, type: "TRANSFER", destinationAccountId: "account-reserve" } as const;
    const id = await createTransaction(userA, transfer, accounts, categories);
    await changeTransactionStatus(userA, id, "confirm", may);
    expect(await Promise.all([balance(db), balance(db, "account-reserve")])).toEqual([38000, 12000]);
    expect(await summary(db, "2026-05")).toMatchObject({ incomeInCents: 0, expenseInCents: 0 });
    expect(await changeTransactionStatus(userA, id, "reverse")).toBe(true);
    expect(await changeTransactionStatus(userA, id, "reverse")).toBe(false);
    expect(await Promise.all([balance(db), balance(db, "account-reserve")])).toEqual([50000, 0]);
  });

  it("compensa a edição entre meses e a exclusão repetida", async () => {
    const id = await createTransaction(userA, expense, accounts, categories);
    await changeTransactionStatus(userA, id, "confirm", may);
    await updateTransaction(id, { ...expense, status: "SETTLED", date: june, amountInCents: 10000 }, accounts, categories, userA);
    expect(await balance(db)).toBe(40000);
    expect(await summary(db, "2026-05")).toMatchObject({ expenseInCents: 0 });
    expect(await summary(db, "2026-06")).toMatchObject({ expenseInCents: 10000 });
    await deleteTransaction(id);
    await deleteTransaction(id);
    expect(await balance(db)).toBe(50000);
    expect(await summary(db, "2026-06")).toMatchObject({ expenseInCents: 0 });
  });

  it("reconcilia o mês inteiro e preserva despesas quando uma receita é efetivada", async () => {
    const expenseId = await createTransaction(userA, expense, accounts, categories);
    const incomeId = await createTransaction(userA, { ...expense, type: "INCOME", categoryId: "category-income" }, accounts, categories);
    await createTransaction(userA, { ...expense, date: may }, accounts, categories);
    const lastDayOfMay = new Date("2026-06-01T02:30:00Z");
    await changeTransactionStatus(userA, expenseId, "confirm", lastDayOfMay);
    await changeTransactionStatus(userA, incomeId, "confirm", may);
    const expected = { incomeInCents: 12000, expenseInCents: 12000, categorySpending: { "category-a": 12000 } };
    expect(await summary(db, "2026-05")).toMatchObject(expected);
    expect(await rebuildMonthlySummaries(userA, may, may)).toBe(1);
    expect(await summary(db, "2026-05")).toMatchObject(expected);
    expect(await summary(db, "2026-06")).toBeUndefined();
  });

  it("preserva o efeito de um legado futuro ao ler e ao tentar confirmar", async () => {
    const future = Timestamp.fromDate(new Date("2099-04-30T12:00:00-03:00"));
    await setDoc(doc(db, "transactions", "legacy"), { ...transactionData(), date: future });
    await updateDoc(doc(db, "accounts", "account-a"), { currentBalanceInCents: 46710 });
    expect(transactionSituation({ date: future.toDate() }, may)).toBe("SETTLED");
    expect(await changeTransactionStatus(userA, "legacy", "confirm", may)).toBe(false);
    expect(await balance(db)).toBe(46710);
  });

  it("revisa adiantamento e despesa legados, retomando após uma aplicação parcial", async () => {
    const date = Timestamp.fromDate(new Date("2099-05-12T12:00:00-03:00"));
    const income = {
      ...transactionData(), date, type: "INCOME", categoryId: "category-income", amountInCents: 60000,
      recurringTransactionId: "recurring-advance", occurrenceKey: "2099-05-12", description: "Adiantamento",
    };
    const expense = { ...transactionData(), date, accountId: "account-reserve", amountInCents: 10000 };
    const settled = { ...transactionData(), date, status: "SETTLED", plannedDate: date, effectiveDate: date, amountInCents: 5000 };
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const seed = context.firestore() as unknown as Firestore;
      await Promise.all([
        setDoc(doc(seed, "transactions", "a-advance"), income),
        setDoc(doc(seed, "transactions", "b-expense"), expense),
        setDoc(doc(seed, "transactions", "settled"), settled),
        updateDoc(doc(seed, "accounts", "account-a"), { initialBalanceInCents: 95000, currentBalanceInCents: 150000 }),
        updateDoc(doc(seed, "accounts", "account-reserve"), { initialBalanceInCents: 30000, currentBalanceInCents: 20000 }),
        setDoc(doc(seed, "monthlySummaries", `${userA}_2099-05`), {
          userId: userA, monthKey: "2099-05", createdAt: now, updatedAt: now,
          incomeInCents: 0, expenseInCents: 10000, transactionCount: 1, categorySpending: { "category-a": 10000 },
        }),
      ]);
    });

    const data = await loadLegacyReview(userA);
    expect(data.candidates.map(({ id }) => id)).toEqual(["a-advance", "b-expense"]);
    const keep = new Set<string>();
    const kept = await confirmLegacyReview(userA, prepareLegacyReview(previewLegacyReview(data, keep), keep));
    expect(kept.accounts.find(({ id }) => id === "account-a")).toMatchObject({ before: 150000, after: 150000 });
    expect((await getDoc(doc(db, "transactions", "a-advance"))).data()?.status).toBeUndefined();

    const selected = new Set(["a-advance", "b-expense"]);
    const preview = previewLegacyReview(data, selected);
    expect(preview.map(({ projectedBalance }) => projectedBalance)).toEqual([90000, 30000]);
    const review = prepareLegacyReview(preview, selected);

    const reserve = doc(db, "accounts", "account-reserve");
    const reserveData = (await getDoc(reserve)).data();
    if (!reserveData) throw new Error("Conta de teste ausente.");
    await deleteDoc(reserve);
    await expect(confirmLegacyReview(userA, review)).rejects.toThrow();
    expect(await balance(db)).toBe(90000);
    expect((await getDoc(doc(db, "transactions", "b-expense"))).data()?.status).toBeUndefined();
    await setDoc(reserve, reserveData);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await confirmLegacyReview(userA, JSON.parse(JSON.stringify(review)));
      expect(result.conflicts).toEqual([]);
      expect(result.accounts.map(({ after }) => after)).toEqual([90000, 30000]);
    }
    expect((await getDoc(doc(db, "transactions", "a-advance"))).data()).toMatchObject({
      ...income, status: "PLANNED", plannedDate: date, effectiveDate: null, updatedAt: expect.any(Timestamp),
    });
    expect(await summary(db, "2099-05")).toMatchObject({
      incomeInCents: 0, expenseInCents: 5000, transactionCount: 1, categorySpending: { "category-a": 5000 },
    });
    expect((await loadLegacyReview(userA)).candidates).toEqual([]);
    for (const account of data.accounts) {
      const movements: Parameters<typeof calculateAccountBalance>[1] = [
        ...data.candidates.map((item) => ({ ...item, status: "PLANNED" as const })), {
        ...settled, type: "EXPENSE", status: "SETTLED", date: date.toDate(), effectiveDate: date.toDate(), plannedDate: date.toDate(),
        id: "settled", createdAt: now.toDate(), updatedAt: now.toDate(),
      }];
      expect(await balance(db, account.id)).toBe(calculateAccountBalance(account, movements));
    }
  }, 20000);

  it("rejeita estados e combinações de datas inválidas e isola o documento", async () => {
    const planned = { ...transactionData(), status: "PLANNED", plannedDate: now, effectiveDate: null };
    const ref = doc(db, "transactions", "planned");
    await assertFails(setDoc(ref, { ...planned, status: "OVERDUE" }));
    await assertFails(setDoc(ref, { ...planned, effectiveDate: now }));
    await assertFails(setDoc(ref, { ...planned, status: "SETTLED" }));
    await assertFails(setDoc(ref, { ...planned, plannedDate: Timestamp.fromDate(april) }));
    await assertSucceeds(setDoc(ref, planned));
    await assertFails(getDoc(doc(authedDb(userB), "transactions", "planned")));
  });

  it("reutiliza a ocorrência de conta e a compra recorrente de cartão", async () => {
    const recurrence = {
      amountInCents: expense.amountInCents, accountId: expense.accountId, categoryId: expense.categoryId,
      userId: userA, id: "rent", type: "EXPENSE", status: "ACTIVE", targetType: "ACCOUNT", frequency: "MONTHLY",
      requiresConfirmation: true, description: "Aluguel", startDate: april, nextOccurrenceDate: april, createdAt: april, updatedAt: april,
    } satisfies RecurringTransaction;
    const persisted = { ...recurrence, startDate: Timestamp.fromDate(april), nextOccurrenceDate: Timestamp.fromDate(april), createdAt: now, updatedAt: now };
    await setDoc(doc(db, "recurringTransactions", recurrence.id), persisted);
    await processDueRecurringTransactions(userA, [recurrence], categories, [], { today: may });
    await processDueRecurringTransactions(userA, [recurrence], categories, [], { today: may });
    const id = buildRecurringOccurrenceId(recurrence.id, april);
    expect((await getDoc(doc(db, "transactions", id))).data()).toMatchObject({ status: "PLANNED", occurrenceKey: "2026-04-30" });
    expect((await getDocs(query(collection(db, "transactions"), where("userId", "==", userA)))).size).toBe(1);
    expect(await balance(db)).toBe(50000);

    const card = { ...cardData(), id: "recurring-card", status: "ACTIVE", createdAt: now.toDate(), updatedAt: now.toDate() } satisfies CreditCard;
    await setDoc(doc(db, "cards", card.id), cardData());
    const cardRecurrence = { ...recurrence, id: "subscription", targetType: "CARD", cardId: card.id, requiresConfirmation: false } as const;
    await setDoc(doc(db, "recurringTransactions", cardRecurrence.id), { ...persisted, id: cardRecurrence.id, targetType: "CARD", cardId: card.id, requiresConfirmation: false });
    await processDueRecurringTransactions(userA, [cardRecurrence], categories, [card], { today: may });
    await processDueRecurringTransactions(userA, [cardRecurrence], categories, [card], { today: may });
    expect((await getDocs(query(collection(db, "cardPurchases"), where("userId", "==", userA)))).size).toBe(1);
    expect(await balance(db)).toBe(50000);
  }, 15000);
});

function cardData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    name: "Visa Gold",
    institution: "Banco",
    limitInCents: 500000,
    committedLimitInCents: 0,
    closingDay: 10,
    dueDay: 20,
    color: "#2563eb",
    status: "ACTIVE",
  };
}

function invoiceData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    cardId: "card-a",
    cycleKey: "2026-08",
    totalInCents: 10000,
    paidInCents: 0,
    closingDate: now,
    dueDate: now,
    status: "OPEN",
  };
}

function recurringTransactionData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    amountInCents: 45000,
    type: "EXPENSE",
    targetType: "ACCOUNT",
    frequency: "MONTHLY",
    status: "ACTIVE",
    categoryId: "category-a",
    accountId: "account-a",
    description: "Aluguel",
    startDate: now,
    nextOccurrenceDate: now,
  };
}

function budgetData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    name: "Mercado mensal",
    categoryId: "category-a",
    limitInCents: 100000,
    startDate: now,
    endDate: Timestamp.fromDate(new Date("2026-08-31T23:59:59.000Z")),
    status: "ACTIVE",
  };
}

function goalData(userId = userA) {
  return {
    userId,
    createdAt: now,
    updatedAt: now,
    name: "Reserva",
    targetAmountInCents: 500000,
    currentAmountInCents: 100000,
    deadline: null,
    category: "Emergencia",
    icon: "Target",
    status: "ACTIVE",
  };
}

async function seedPrivateDoc(collectionName: string, id: string, data: Record<string, unknown>) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), collectionName, id), data);
  });
}

describe("Firestore security rules", () => {
  it("allows users to read only their own financial documents", async () => {
    await seedPrivateDoc("accounts", "own-account", accountData(userA));
    await seedPrivateDoc("accounts", "other-account", accountData(userB));

    const dbA = authedDb(userA);

    await assertSucceeds(getDoc(doc(dbA, "accounts", "own-account")));
    await assertFails(getDoc(doc(dbA, "accounts", "other-account")));
    await assertSucceeds(getDocs(query(collection(dbA, "accounts"), where("userId", "==", userA))));
    await assertFails(getDocs(query(collection(dbA, "accounts"), where("userId", "==", userB))));
    await assertFails(getDocs(collection(dbA, "accounts")));
  });

  it("requires created financial documents to belong to the authenticated user", async () => {
    const dbA = authedDb(userA);

    await assertSucceeds(setDoc(doc(dbA, "accounts", "account-a"), accountData(userA)));
    await assertSucceeds(setDoc(doc(dbA, "categories", "category-a"), categoryData(userA)));
    await assertFails(setDoc(doc(dbA, "accounts", "spoofed-account"), accountData(userB)));
    await assertFails(setDoc(doc(dbA, "transactions", "spoofed-transaction"), transactionData(userB)));
  });

  it("prevents changing userId on existing financial documents", async () => {
    await seedPrivateDoc("accounts", "account-a", accountData(userA));
    const dbA = authedDb(userA);

    await assertSucceeds(updateDoc(doc(dbA, "accounts", "account-a"), { name: "Reserva", updatedAt: now }));
    await assertFails(updateDoc(doc(dbA, "accounts", "account-a"), { userId: userB, updatedAt: now }));
  });

  it("prevents users from modifying or deleting another user's documents", async () => {
    await seedPrivateDoc("transactions", "transaction-b", transactionData(userB));
    const dbA = authedDb(userA);

    await assertFails(updateDoc(doc(dbA, "transactions", "transaction-b"), { description: "Alterado", updatedAt: now }));
    await assertFails(deleteDoc(doc(dbA, "transactions", "transaction-b")));
  });

  it("validates fundamental fields for known private collections", async () => {
    const dbA = authedDb(userA);
    const invalidAccount = {
      userId: userA,
      createdAt: now,
      updatedAt: now,
      name: "Sem saldo",
      status: "ACTIVE",
    };
    const invalidTransaction = {
      ...transactionData(userA),
      type: "unsupported",
    };
    const invalidCategory = {
      ...categoryData(userA),
      type: "TRANSFER",
    };

    await assertFails(setDoc(doc(dbA, "accounts", "invalid-account"), invalidAccount));
    await assertFails(setDoc(doc(dbA, "transactions", "invalid-transaction"), invalidTransaction));
    await assertFails(setDoc(doc(dbA, "categories", "invalid-category"), invalidCategory));
  });

  it("allows owners to delete categories for account cleanup and protects default flags", async () => {
    await seedPrivateDoc("categories", "category-a", { ...categoryData(userA), isDefault: true });
    const dbA = authedDb(userA);

    await assertSucceeds(updateDoc(doc(dbA, "categories", "category-a"), { status: "ARCHIVED", updatedAt: now }));
    await assertFails(updateDoc(doc(dbA, "categories", "category-a"), { isDefault: false, updatedAt: now }));
    await assertSucceeds(deleteDoc(doc(dbA, "categories", "category-a")));
  });

  it("allows repairing legacy owned categories and accounts with valid private schemas", async () => {
    await seedPrivateDoc("categories", "legacy-category", { userId: userA, name: "Outros" });
    await seedPrivateDoc("accounts", "legacy-account", { userId: userA, name: "Conta antiga", balanceInCents: 100000, archived: false });
    const dbA = authedDb(userA);

    await assertSucceeds(setDoc(doc(dbA, "categories", "legacy-category"), categoryData(userA), { merge: true }));
    await assertSucceeds(updateDoc(doc(dbA, "accounts", "legacy-account"), {
      userId: userA,
      createdAt: now,
      updatedAt: now,
      name: "Conta antiga",
      type: "CHECKING",
      initialBalanceInCents: 100000,
      currentBalanceInCents: 100000,
      color: "#059669",
      icon: "Landmark",
      status: "ACTIVE",
    }));
  });

  it("keeps salary, balance, expense, cards, history, and goals collections non-public", async () => {
    await seedPrivateDoc("cards", "card-a", {
      userId: userA,
      createdAt: now,
      updatedAt: now,
      name: "Cartao",
      limitInCents: 300000,
    });

    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    const publicDb = testEnv.unauthenticatedContext().firestore();
    const privateCollections = ["salaries", "balances", "expenses", "history", "salarios", "saldos", "gastos", "historico", "metas"];

    await assertSucceeds(getDoc(doc(dbA, "cards", "card-a")));
    await assertFails(getDoc(doc(dbB, "cards", "card-a")));
    await assertFails(getDoc(doc(publicDb, "cards", "card-a")));

    for (const collectionName of privateCollections) {
      await assertSucceeds(setDoc(doc(dbA, collectionName, "own-doc"), { userId: userA, createdAt: now, updatedAt: now }));
      await assertFails(setDoc(doc(dbA, collectionName, "spoofed-doc"), { userId: userB, createdAt: now, updatedAt: now }));
      await assertFails(setDoc(doc(publicDb, collectionName, "public-doc"), { userId: userA, createdAt: now, updatedAt: now }));
    }
  });

  it("restricts user profiles to the matching authenticated user", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    const profileA = {
      id: userA,
      email: "a@example.com",
      displayName: "User A",
      locale: "pt-BR",
      currency: "BRL",
      timeZone: "America/Sao_Paulo",
    };

    await assertSucceeds(setDoc(doc(dbA, "users", userA), profileA));
    await assertFails(getDoc(doc(dbB, "users", userA)));
    await assertFails(setDoc(doc(dbA, "users", userB), { ...profileA, id: userB }));
    await assertFails(updateDoc(doc(dbA, "users", userA), { id: userB }));
    await assertFails(updateDoc(doc(dbA, "users", userA), { financialMonthStartDay: 10 }));
    await assertSucceeds(updateDoc(doc(dbA, "users", userA), { onboardingStatus: "IN_PROGRESS", onboardingStep: 2, onboardingCompletedAt: null, onboardingVersion: 1 }));
    await assertFails(updateDoc(doc(dbA, "users", userA), { onboardingStatus: "INVALID" }));
    await assertFails(updateDoc(doc(dbB, "users", userA), { onboardingStatus: "SKIPPED", onboardingStep: 1 }));

    await assertSucceeds(deleteDoc(doc(dbA, "users", userA)));
    await assertSucceeds(setDoc(doc(dbA, "users", userA), { ...profileA, financialMonthStartDay: 15 }));
    await assertSucceeds(updateDoc(doc(dbA, "users", userA), { displayName: "Perfil legado" }));

    const storedProfile = await getDoc(doc(dbA, "users", userA));
    expect(storedProfile.exists()).toBe(true);
    await assertSucceeds(deleteDoc(doc(dbA, "users", userA)));
  });

  it("denies undeclared collections by default", async () => {
    const dbA = authedDb(userA);

    await assertFails(setDoc(doc(dbA, "publicReports", "report-a"), { userId: userA, createdAt: now, updatedAt: now }));
    await assertFails(getDoc(doc(dbA, "publicReports", "report-a")));
  });

  it("supports the financial workflow while preserving user isolation", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    const accountRef = doc(dbA, "accounts", "workflow-account");
    const categoryRef = doc(dbA, "categories", "workflow-category");
    const expenseRef = doc(dbA, "transactions", "workflow-expense");
    const incomeCategoryRef = doc(dbA, "categories", "workflow-income-category");
    const incomeRef = doc(dbA, "transactions", "workflow-income");
    const summaryRef = doc(dbA, "monthlySummaries", `${userA}_2026-08`);

    await assertSucceeds(setDoc(accountRef, {
      ...accountData(userA),
      initialBalanceInCents: 100000,
      currentBalanceInCents: 100000,
    }));
    await assertSucceeds(setDoc(categoryRef, categoryData(userA)));
    await assertSucceeds(setDoc(incomeCategoryRef, {
      ...categoryData(userA),
      name: "Receita personalizada",
      type: "INCOME",
    }));

    await assertSucceeds(runTransaction(dbA, async (transaction) => {
      const account = await transaction.get(accountRef);
      transaction.update(accountRef, {
        currentBalanceInCents: account.data()?.currentBalanceInCents - 10000,
        updatedAt: now,
      });
      transaction.set(expenseRef, {
        ...transactionData(userA),
        amountInCents: 10000,
        description: "Despesa de teste",
        accountId: "workflow-account",
        categoryId: "workflow-category",
      });
    }));

    expect((await getDoc(accountRef)).data()?.currentBalanceInCents).toBe(90000);

    await assertSucceeds(runTransaction(dbA, async (transaction) => {
      const account = await transaction.get(accountRef);
      transaction.update(accountRef, {
        currentBalanceInCents: account.data()?.currentBalanceInCents + 200000,
        updatedAt: now,
      });
      transaction.set(incomeRef, {
        ...transactionData(userA),
        amountInCents: 200000,
        description: "Receita de teste",
        type: "INCOME",
        accountId: "workflow-account",
        categoryId: "workflow-income-category",
      });
      transaction.set(summaryRef, {
        userId: userA,
        createdAt: now,
        updatedAt: now,
        monthKey: "2026-08",
        incomeInCents: increment(200000),
        expenseInCents: increment(0),
        transactionCount: increment(1),
        categorySpending: {},
      }, { merge: true });
    }));

    expect((await getDoc(accountRef)).data()?.currentBalanceInCents).toBe(290000);
    await assertSucceeds(getDoc(expenseRef));
    await assertSucceeds(getDoc(incomeRef));
    expect((await getDoc(summaryRef)).data()?.incomeInCents).toBe(200000);
    await assertFails(getDoc(doc(dbB, "accounts", "workflow-account")));
    await assertFails(getDoc(doc(dbB, "categories", "workflow-category")));
    await assertFails(getDoc(doc(dbB, "transactions", "workflow-expense")));
  });

  it("supports credit card purchase, invoice, and payment isolation", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    const cardRef = doc(dbA, "cards", "card-a");
    const invoiceRef = doc(dbA, "cardInvoices", "card-a_2026-08");
    const purchaseRef = doc(dbA, "cardPurchases", "purchase-a");
    const installmentRef = doc(dbA, "cardInstallments", "purchase-a_1");
    const paymentRef = doc(dbA, "cardPayments", "payment-a");
    const accountRef = doc(dbA, "accounts", "payment-account");
    const cardCategoryRef = doc(dbA, "categories", "card-category");

    await assertSucceeds(setDoc(cardRef, cardData(userA)));
    await assertSucceeds(setDoc(doc(dbA, "cards", "unused-card"), cardData(userA)));
    await assertFails(deleteDoc(doc(dbB, "cards", "unused-card")));
    await assertSucceeds(deleteDoc(doc(dbA, "cards", "unused-card")));
    await assertSucceeds(setDoc(cardCategoryRef, categoryData(userA)));
    await assertSucceeds(setDoc(accountRef, {
      ...accountData(userA),
      initialBalanceInCents: 100000,
      currentBalanceInCents: 100000,
    }));
    await assertSucceeds(getDoc(doc(dbA, "cardPurchases", "missing-purchase")));
    await assertSucceeds(getDoc(doc(dbA, "cardInvoices", "missing-invoice")));
    await assertSucceeds(getDoc(doc(dbA, "cardInstallments", "missing-installment")));
    await assertSucceeds(runTransaction(dbA, async (transaction) => {
      const missingPurchase = await transaction.get(purchaseRef);
      const missingInvoice = await transaction.get(invoiceRef);
      const missingInstallment = await transaction.get(installmentRef);
      expect(missingPurchase.exists()).toBe(false);
      expect(missingInvoice.exists()).toBe(false);
      expect(missingInstallment.exists()).toBe(false);
    }));

    await assertSucceeds(runTransaction(dbA, async (transaction) => {
      const card = await transaction.get(cardRef);
      transaction.update(cardRef, { committedLimitInCents: card.data()?.committedLimitInCents + 10000, updatedAt: now });
      transaction.set(purchaseRef, {
        userId: userA,
        createdAt: now,
        updatedAt: now,
        cardId: "card-a",
        categoryId: "card-category",
        description: "Compra teste",
        amountInCents: 10000,
        purchaseDate: now,
        installmentsCount: 1,
        firstInstallmentDate: now,
        idempotencyKey: "purchase-a",
      });
      transaction.set(invoiceRef, invoiceData(userA));
      transaction.set(installmentRef, {
        userId: userA,
        createdAt: now,
        updatedAt: now,
        purchaseId: "purchase-a",
        cardId: "card-a",
        categoryId: "card-category",
        invoiceId: "card-a_2026-08",
        installmentNumber: 1,
        installmentsCount: 1,
        amountInCents: 10000,
        dueDate: now,
        description: "Compra teste",
        status: "OPEN",
      });
    }));
    await assertSucceeds(setDoc(doc(dbA, "cardPurchases", "purchase-editable"), {
      userId: userA,
      createdAt: now,
      updatedAt: now,
      cardId: "card-a",
      description: "Compra editavel",
      amountInCents: 5000,
      purchaseDate: now,
      installmentsCount: 1,
      firstInstallmentDate: now,
      idempotencyKey: "purchase-editable",
    }));
    await assertSucceeds(setDoc(doc(dbA, "cardInstallments", "purchase-editable_1"), {
      userId: userA,
      createdAt: now,
      updatedAt: now,
      purchaseId: "purchase-editable",
      cardId: "card-a",
      invoiceId: "card-a_2026-08",
      installmentNumber: 1,
      installmentsCount: 1,
      amountInCents: 5000,
      dueDate: now,
      description: "Compra editavel",
      status: "OPEN",
    }));
    await assertSucceeds(updateDoc(doc(dbA, "cardPurchases", "purchase-editable"), {
      description: "Compra editada",
      amountInCents: 6000,
      updatedAt: now,
    }));
    await assertFails(updateDoc(doc(dbB, "cardPurchases", "purchase-editable"), {
      description: "Compra invadida",
      updatedAt: now,
    }));
    await assertFails(deleteDoc(doc(dbB, "cardPurchases", "purchase-editable")));
    await assertSucceeds(deleteDoc(doc(dbA, "cardInstallments", "purchase-editable_1")));
    await assertSucceeds(deleteDoc(doc(dbA, "cardPurchases", "purchase-editable")));
    await assertSucceeds(setDoc(doc(dbA, "cardInvoices", "card-a_2026-09"), {
      ...invoiceData(userA),
      cycleKey: "2026-09",
    }));
    await assertFails(deleteDoc(doc(dbB, "cardInvoices", "card-a_2026-09")));
    await assertSucceeds(deleteDoc(doc(dbA, "cardInvoices", "card-a_2026-09")));
    await assertSucceeds(setDoc(doc(dbA, "cardPayments", "payment-delete"), {
      userId: userA,
      createdAt: now,
      updatedAt: now,
      cardId: "card-a",
      invoiceId: "card-a_2026-08",
      accountId: "payment-account",
      amountInCents: 1000,
      paidAt: now,
    }));
    await assertFails(deleteDoc(doc(dbB, "cardPayments", "payment-delete")));
    await assertSucceeds(deleteDoc(doc(dbA, "cardPayments", "payment-delete")));

    await assertSucceeds(runTransaction(dbA, async (transaction) => {
      const card = await transaction.get(cardRef);
      const account = await transaction.get(accountRef);
      transaction.update(accountRef, { currentBalanceInCents: account.data()?.currentBalanceInCents - 10000, updatedAt: now });
      transaction.update(cardRef, { committedLimitInCents: card.data()?.committedLimitInCents - 10000, updatedAt: now });
      transaction.update(invoiceRef, { paidInCents: 10000, status: "PAID", updatedAt: now });
      transaction.set(paymentRef, {
        userId: userA,
        createdAt: now,
        updatedAt: now,
        cardId: "card-a",
        invoiceId: "card-a_2026-08",
        accountId: "payment-account",
        amountInCents: 10000,
        paidAt: now,
      });
    }));

    expect((await getDoc(cardRef)).data()?.committedLimitInCents).toBe(0);
    expect((await getDoc(accountRef)).data()?.currentBalanceInCents).toBe(90000);
    await assertFails(getDoc(doc(dbB, "cards", "card-a")));
    await assertFails(getDoc(doc(dbB, "cardInvoices", "card-a_2026-08")));
    await assertFails(setDoc(doc(dbB, "cardPurchases", "spoof"), {
      userId: userB,
      createdAt: now,
      updatedAt: now,
      cardId: "card-a",
      description: "Compra indevida",
      amountInCents: 10000,
      purchaseDate: now,
      installmentsCount: 1,
      firstInstallmentDate: now,
      idempotencyKey: "spoof",
    }));
  });

  it("protects recurring transactions with ownership and valid references", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);

    await assertSucceeds(setDoc(doc(dbA, "accounts", "account-a"), accountData(userA)));
    await assertSucceeds(setDoc(doc(dbA, "categories", "category-a"), categoryData(userA)));
    await assertSucceeds(setDoc(doc(dbA, "recurringTransactions", "rent"), recurringTransactionData(userA)));
    await assertSucceeds(updateDoc(doc(dbA, "recurringTransactions", "rent"), {
      status: "PAUSED",
      updatedAt: now,
    }));
    await assertFails(setDoc(doc(dbA, "recurringTransactions", "spoof"), recurringTransactionData(userB)));
    await assertFails(setDoc(doc(dbA, "recurringTransactions", "invalid-category"), {
      ...recurringTransactionData(userA),
      categoryId: "missing-category",
    }));
    await assertFails(getDoc(doc(dbB, "recurringTransactions", "rent")));
    await assertSucceeds(deleteDoc(doc(dbA, "recurringTransactions", "rent")));
  });

  it("protects budgets and validates their expense category and period", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    await assertSucceeds(setDoc(doc(dbA, "categories", "category-a"), categoryData(userA)));
    await assertSucceeds(setDoc(doc(dbA, "budgets", "monthly"), budgetData(userA)));
    await assertFails(getDoc(doc(dbB, "budgets", "monthly")));
    await assertFails(setDoc(doc(dbA, "budgets", "spoof"), budgetData(userB)));
    await assertFails(setDoc(doc(dbA, "budgets", "invalid"), { ...budgetData(userA), endDate: Timestamp.fromDate(new Date("2026-07-31T12:00:00.000Z")) }));
    await assertSucceeds(updateDoc(doc(dbA, "budgets", "monthly"), { status: "ARCHIVED", updatedAt: now }));
    await assertSucceeds(deleteDoc(doc(dbA, "budgets", "monthly")));
  });

  it("protects goals and accepts completion only after the target", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    await assertSucceeds(setDoc(doc(dbA, "goals", "reserve"), goalData(userA)));
    await assertFails(getDoc(doc(dbB, "goals", "reserve")));
    await assertFails(setDoc(doc(dbA, "goals", "spoof"), goalData(userB)));
    await assertFails(updateDoc(doc(dbA, "goals", "reserve"), { status: "COMPLETED", updatedAt: now }));
    await assertSucceeds(updateDoc(doc(dbA, "goals", "reserve"), { currentAmountInCents: 500000, status: "COMPLETED", updatedAt: now }));
    await assertSucceeds(updateDoc(doc(dbA, "goals", "reserve"), { status: "ARCHIVED", updatedAt: now }));
    await assertSucceeds(deleteDoc(doc(dbA, "goals", "reserve")));
  });

  it("authorizes administration without granting access to private finances", async () => {
    await seedPrivateDoc("admins", userA, { active: true, createdAt: now });
    await seedPrivateDoc("accounts", "private-account", accountData(userB));
    await seedPrivateDoc("adminMetrics", "overview", { registeredUsers: 12, updatedAt: now });
    const adminDb = authedDb(userA);
    const commonDb = authedDb(userB);
    const publicDb = testEnv.unauthenticatedContext().firestore();
    const globalCategory = { name: "Moradia", type: "EXPENSE", icon: "Home", color: "#059669", status: "ACTIVE", createdAt: now, updatedAt: now };
    const audit = { userId: userA, action: "CREATE", entity: "globalCategory", entityId: "housing", createdAt: now };

    await assertSucceeds(getDoc(doc(adminDb, "admins", userA)));
    await assertFails(getDoc(doc(commonDb, "admins", userA)));
    await assertFails(setDoc(doc(adminDb, "admins", userB), { active: true, createdAt: now }));
    await assertSucceeds(getDoc(doc(adminDb, "adminMetrics", "overview")));
    await assertFails(getDoc(doc(commonDb, "adminMetrics", "overview")));
    await assertSucceeds(setDoc(doc(adminDb, "globalCategories", "housing"), globalCategory));
    await assertSucceeds(getDoc(doc(commonDb, "globalCategories", "housing")));
    await assertFails(getDoc(doc(publicDb, "globalCategories", "housing")));
    await assertFails(setDoc(doc(commonDb, "globalCategories", "invader"), globalCategory));
    await assertSucceeds(setDoc(doc(adminDb, "auditLogs", "event"), audit));
    await assertFails(setDoc(doc(commonDb, "auditLogs", "event-2"), { ...audit, userId: userB }));
    await assertFails(updateDoc(doc(adminDb, "auditLogs", "event"), { action: "ALTERED" }));
    await assertFails(deleteDoc(doc(adminDb, "auditLogs", "event")));
    await assertFails(getDoc(doc(adminDb, "accounts", "private-account")));
    await assertSucceeds(deleteDoc(doc(adminDb, "admins", userA)));
  });

  it("allows monthly summary increments only for the authenticated owner", async () => {
    const dbA = authedDb(userA);
    const dbB = authedDb(userB);
    const summaryRef = doc(dbA, "monthlySummaries", `${userA}_2026-08`);

    await assertSucceeds(setDoc(summaryRef, {
      userId: userA,
      monthKey: "2026-08",
      incomeInCents: increment(0),
      expenseInCents: increment(1111),
      transactionCount: increment(1),
      categorySpending: {
        [`${userA}_EXPENSE_compras`]: increment(1111),
      },
      createdAt: now,
      updatedAt: now,
    }, { merge: true }));

    expect((await getDoc(summaryRef)).data()?.categorySpending[`${userA}_EXPENSE_compras`]).toBe(1111);
    await assertFails(getDoc(doc(dbB, "monthlySummaries", `${userA}_2026-08`)));
  });
});
