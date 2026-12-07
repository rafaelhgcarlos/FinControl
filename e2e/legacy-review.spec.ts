import { expect, test } from "@playwright/test";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Timestamp, collection, doc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";
import { fillCurrency, registerDisposableUser } from "./helpers";

test("revisa um adiantamento legado de R$ 600 com confirmação e retomada", async ({ page, context }) => {
  await registerDisposableUser(page, "revisao-legado");
  await page.goto("/app/accounts");
  await page.getByRole("button", { name: "Criar primeira conta" }).click();
  const name = `Conta revisão ${Date.now()}`;
  await page.getByLabel("Nome").fill(name);
  await fillCurrency(page, "Saldo inicial", 90000);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Conta criada.")).toBeVisible();

  const emulator = await initializeTestEnvironment({ projectId: "demo-fincontrol" });
  try {
    await emulator.withSecurityRulesDisabled(async (testContext) => {
      const db = testContext.firestore();
      const account = (await getDocs(query(collection(db, "accounts"), where("name", "==", name)))).docs[0];
      const { userId } = account.data();
      const categories = await getDocs(query(collection(db, "categories"), where("userId", "==", userId), where("type", "==", "INCOME")));
      const now = Timestamp.now();
      await Promise.all([
        updateDoc(account.ref, { currentBalanceInCents: 150000 }),
        setDoc(doc(db, "transactions", `advance-${userId}`), {
          userId, accountId: account.id, categoryId: categories.docs[0].id,
          type: "INCOME", amountInCents: 60000, description: "Adiantamento legado",
          date: Timestamp.fromDate(new Date(Date.now() + 7 * 86400000)), createdAt: now, updatedAt: now,
        }),
      ]);
    });
  } finally {
    await emulator.cleanup();
  }

  await page.goto("/app/transactions");
  const open = page.getByRole("button", { name: "Revisar lançamentos futuros antigos" });
  const dialog = page.getByRole("dialog", { name: "Revisar lançamentos futuros antigos" });
  const decision = dialog.getByRole("combobox", { name: /Adiantamento legado/ });
  const confirm = dialog.getByRole("button", { name: "Confirmar revisão" });
  await open.click();
  await expect(decision).toHaveValue("keep");
  await expect(dialog.getByText(/Saldo atual R\$\s*1\.500,00/)).toBeVisible();
  await confirm.click();
  await expect(dialog.getByText(/Saldo após a revisão R\$\s*1\.500,00/)).toBeVisible();
  await dialog.getByRole("button", { name: "Concluir" }).click();

  await open.click();
  await decision.selectOption("planned");
  await expect(dialog.getByText(/Saldo após as escolhas R\$\s*900,00/)).toBeVisible();
  await context.setOffline(true);
  await confirm.click();
  await expect(dialog.getByRole("alert")).toBeVisible({ timeout: 15000 });
  await context.setOffline(false);
  await page.reload();
  await open.click();
  await dialog.getByRole("button", { name: "Retomar confirmação" }).click();
  await expect(dialog.getByText(/Saldo após a revisão R\$\s*900,00/)).toBeVisible();
  await dialog.getByRole("button", { name: "Concluir" }).click();
  await page.getByLabel("Situação").selectOption("PLANNED");
  await expect(page.getByRole("row").filter({ hasText: "Adiantamento legado" }).getByText("Previsto", { exact: true })).toBeVisible();
  await open.click();
  await expect(dialog.getByText("Nenhum lançamento futuro antigo para revisar.")).toBeVisible();
});
