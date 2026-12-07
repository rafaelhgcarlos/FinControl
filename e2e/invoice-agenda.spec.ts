import { expect, test } from "@playwright/test";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Timestamp, collection, doc, getDocs, query, where, writeBatch } from "firebase/firestore";
import { fillCurrency, registerDisposableUser } from "./helpers";

test("agenda abre a fatura certa, reserva, retoma o pagamento e estorna", async ({ page, context }) => {
  test.setTimeout(65000);
  const email = await registerDisposableUser(page, "agenda-faturas");
  const emulator = await initializeTestEnvironment({ projectId: "demo-fincontrol" });
  try {
    await emulator.withSecurityRulesDisabled(async (setup) => {
      const db = setup.firestore();
      const users = await getDocs(query(collection(db, "users"), where("email", "==", email)));
      expect(users.size).toBe(1);
      const userId = users.docs[0].id;
      const accountId = `conta-${userId}`;
      const cardId = `principal-${userId}`;
      const otherCardId = `secundario-${userId}`;
      const invoiceId = `${cardId}_2027-02`;
      const janInvoiceId = `${cardId}_2027-01`;
      const dueDate = Timestamp.fromDate(new Date("2027-02-20T23:59:59-03:00"));
      const incomeDate = Timestamp.fromDate(new Date("2027-02-15T12:00:00-03:00"));
      const now = Timestamp.now();
      const common = { userId, createdAt: now, updatedAt: now };
      const batch = writeBatch(db);
      batch.set(doc(db, "accounts", accountId), {
        ...common, name: "Conta pagadora", type: "CHECKING", initialBalanceInCents: 100000, currentBalanceInCents: 100000,
        color: "#059669", icon: "Landmark", status: "ACTIVE",
      });
      batch.set(doc(db, "cards", cardId), {
        ...common, name: "Cartão Principal", limitInCents: 500000, committedLimitInCents: 69000, closingDay: 10, dueDay: 20, color: "#2563eb", status: "ACTIVE",
      });
      batch.set(doc(db, "cards", otherCardId), {
        ...common, name: "Cartão Secundário", limitInCents: 500000, committedLimitInCents: 5000, closingDay: 25, dueDay: 31, color: "#059669", status: "ACTIVE",
      });
      batch.set(doc(db, "cardInvoices", invoiceId), {
        ...common, cardId, cycleKey: "2027-02", totalInCents: 60000, paidInCents: 0, status: "OPEN", dueDate,
        closingDate: Timestamp.fromDate(new Date("2027-02-10T23:59:59-03:00")),
      });
      batch.set(doc(db, "cardInvoices", janInvoiceId), {
        ...common, cardId, cycleKey: "2027-01", totalInCents: 9000, paidInCents: 0, status: "OPEN",
        closingDate: Timestamp.fromDate(new Date("2027-01-10T23:59:59-03:00")), dueDate: Timestamp.fromDate(new Date("2027-01-20T23:59:59-03:00")),
      });
      batch.set(doc(db, "cardInvoices", `${otherCardId}_2027-02`), {
        ...common, cardId: otherCardId, cycleKey: "2027-02", totalInCents: 5000, paidInCents: 0, status: "OPEN",
        closingDate: Timestamp.fromDate(new Date("2027-02-25T23:59:59-03:00")), dueDate: Timestamp.fromDate(new Date("2027-02-28T23:59:59-03:00")),
      });
      for (const [name, amount, number, count, id] of [
        ["Livros", 10000, 1, 1, invoiceId], ["Mercado", 20000, 1, 1, invoiceId], ["Curso", 30000, 2, 6, invoiceId], ["Item de janeiro", 9000, 1, 1, janInvoiceId],
      ] as const) {
        batch.set(doc(db, "cardInstallments", `${cardId}-${name}`), {
          ...common, invoiceId: id, cardId, purchaseId: name, amountInCents: amount,
          installmentNumber: number, installmentsCount: count, description: name, dueDate, status: "OPEN",
        });
      }
      batch.set(doc(db, "transactions", `income-${userId}`), {
        ...common, type: "INCOME", accountId, categoryId: "synthetic-income-category", amountInCents: 50000,
        description: "Recebimento do dia 15", date: incomeDate, plannedDate: incomeDate, effectiveDate: null, status: "PLANNED",
      });
      await batch.commit();
    });
  } finally {
    await emulator.cleanup();
  }

  await page.goto("/app/calendar?mes=2027-02");
  const commitments = page.getByRole("region", { name: "Faturas em aberto" });
  await expect(commitments.getByRole("link")).toHaveCount(2);
  await expect(commitments.getByRole("link").nth(0)).toContainText("Cartão Principal");
  await expect(commitments.getByRole("link").nth(1)).toContainText("28/02/2027");
  await commitments.getByRole("link", { name: /Cartão Principal.*600,00 em aberto/ }).click();
  await expect(page.getByRole("heading", { name: "Fatura 2027-02" })).toBeVisible();
  for (const item of ["Livros", "Mercado", "Curso", "2 de 6"]) await expect(page.getByText(item, { exact: true })).toBeVisible();
  await expect(page.getByText("Item de janeiro")).toHaveCount(0);

  await page.getByRole("button", { name: "Vincular a recebimento" }).click();
  await page.getByLabel("Recebimento", { exact: true }).selectOption({ label: "15/02/2027 · Recebimento do dia 15 · R$ 500,00" });
  await fillCurrency(page, "Valor a reservar", 20000);
  await page.getByRole("button", { name: "Salvar reserva" }).click();
  await expect(page.getByText(/Separar em 15\/02\/2027.*200,00/)).toBeVisible();
  await page.getByRole("link", { name: "Voltar à agenda" }).click();
  const principal = commitments.getByRole("link", { name: /Cartão Principal/ });
  await expect(commitments.getByRole("link")).toHaveCount(2);
  await expect(principal).toContainText("600,00 em aberto");
  await expect(principal).toContainText(/Venceu? em 20\/02\/2027/);
  await expect(principal).toContainText("Separar em 15/02/2027");
  await principal.click();

  await page.getByRole("button", { name: "Pagar fatura" }).click();
  const payment = page.getByRole("dialog", { name: "Pagar fatura" });
  await expect(payment.getByLabel("Conta de pagamento")).toContainText("Conta pagadora");
  await fillCurrency(payment, "Valor", 20000);
  await payment.getByRole("button", { name: "Pagar", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Confirmar pagamento" });
  await expect(confirm).toContainText("Conta pagadora");
  await context.setOffline(true);
  await confirm.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(confirm.getByRole("button", { name: "Confirmar", exact: true })).toBeEnabled({ timeout: 20000 });
  await context.setOffline(false);
  await page.reload();
  await page.getByRole("button", { name: "Retomar pagamento" }).click();
  await page.getByRole("dialog", { name: "Retomar pagamento" }).getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Resumo da fatura" }).getByText("R$ 400,00")).toBeVisible();
  const invoiceUrl = page.url();
  const payingAccount = page.getByRole("row").filter({ hasText: "Conta pagadora" });
  await page.goto("/app/accounts");
  await expect(payingAccount.getByText("R$ 800,00", { exact: true })).toBeVisible();
  await page.goto(invoiceUrl);
  const history = page.getByRole("region", { name: "Pagamentos da fatura" });
  await expect(history.getByText("Conta pagadora")).toBeVisible();
  await expect(history.getByRole("button", { name: "Estornar pagamento" })).toHaveCount(1);
  await history.getByRole("button", { name: "Estornar pagamento" }).click();
  await page.getByRole("dialog", { name: "Estornar pagamento" }).getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(history.getByText(/Estornado em/)).toBeVisible();
  await page.getByRole("link", { name: "Voltar à agenda" }).click();
  await expect(principal).toContainText("600,00 em aberto");
  await expect(principal).toContainText("Separar em 15/02/2027");
  await page.goto("/app/accounts");
  await expect(payingAccount.getByText("R$ 1.000,00", { exact: true }).last()).toBeVisible();
});
