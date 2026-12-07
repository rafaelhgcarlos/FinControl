import { expect, test } from "@playwright/test";
import { toSaoPauloDateKey } from "../src/utils/date";
import { fillCurrency, registerDisposableUser } from "./helpers";

test("agendar e baixar uma despesa mantém o saldo correto", async ({ page }) => {
  await registerDisposableUser(page, "previsao");
  await page.goto("/app/accounts");
  await page.getByRole("button", { name: "Criar primeira conta" }).click();
  await page.getByLabel("Nome").fill("Conta de teste");
  await fillCurrency(page, "Saldo inicial", 50000);
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByText("Conta criada.")).toBeVisible();

  await page.goto("/app/transactions");
  await page.getByRole("button", { name: "Novo lançamento", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Novo lançamento" });
  await fillCurrency(dialog, "Valor", 12000);
  const tomorrow = new Date(Date.now() + 86_400_000);
  await dialog.getByLabel("Data", { exact: true }).fill(toSaoPauloDateKey(tomorrow));
  await expect(dialog.getByLabel("Situação")).toHaveValue("PLANNED");
  await dialog.getByRole("button", { name: "Mais opções" }).click();
  await dialog.getByLabel("Descrição").fill("Despesa agendada");
  await dialog.getByRole("button", { name: "Salvar" }).click();
  const history = page.getByRole("row").filter({ hasText: "Despesa agendada" });
  await expect(history.getByText("Previsto", { exact: true })).toBeVisible();

  await page.goto("/app/calendar");
  const tomorrowKey = toSaoPauloDateKey(tomorrow);
  if (tomorrowKey.slice(0, 7) !== toSaoPauloDateKey(new Date()).slice(0, 7)) {
    await page.getByRole("button", { name: "Proximo mes" }).click();
  }
  await page.getByRole("button", { name: String(Number(tomorrowKey.slice(8))), exact: true }).click();
  await expect(page.getByText("Despesa agendada", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Marcar como pago" })).toBeVisible();

  await page.goto("/app");
  const balance = page.getByRole("region", { name: "Resumo financeiro do período" });
  await expect(balance.getByText("R$ 500,00", { exact: true })).toBeVisible();
  await expect(balance.getByText("R$ 120,00", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: /Despesa agendada/ }).click();
  await history.getByRole("button", { name: "Marcar como pago" }).click();
  await expect(page.getByText("Lançamento efetivado.")).toBeVisible();
  await expect(history).toHaveCount(0);
  await page.getByLabel("Situação").selectOption("SETTLED");
  await expect(history.getByText("Efetivado", { exact: true })).toBeVisible();
  await expect(history.getByRole("button", { name: "Marcar como pago" })).toHaveCount(0);

  await page.goto("/app");
  await expect(balance.getByText("R$ 380,00", { exact: true })).toBeVisible();
  await expect(balance.getByText("R$ 120,00", { exact: true })).toBeVisible();
  await expect(page.getByText("Nenhum lançamento previsto.")).toBeVisible();
});
