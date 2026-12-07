import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { Timestamp, collection, doc, getDocs, query, where, writeBatch } from "firebase/firestore";
import { registerDisposableUser } from "./helpers";

test("relatório e CSV usam todo o intervalo sem depender da página da tabela", async ({ page }) => {
  const email = await registerDisposableUser(page, "relatorios");
  const emulator = await initializeTestEnvironment({ projectId: "demo-fincontrol" });
  try {
    await emulator.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const users = await getDocs(query(collection(db, "users"), where("email", "==", email)));
      expect(users.size).toBe(1);
      const userId = users.docs[0].id;
      const timestamp = Timestamp.fromDate(new Date("2026-01-01T12:00:00Z"));
      const batch = writeBatch(db);
      function seed(id: string, description: string, instant: string, amountInCents: number, type: "INCOME" | "EXPENSE") {
        const date = Timestamp.fromDate(new Date(instant));
        batch.set(doc(db, "transactions", `${userId}-${id}`), {
          userId, type, description, amountInCents, accountId: "synthetic-report-account",
          categoryId: "synthetic-report-category", date, effectiveDate: date, plannedDate: date,
          status: "SETTLED", createdAt: timestamp, updatedAt: timestamp,
        });
      }
      seed("before", "Fora antes", "2026-01-28T02:59:59.999Z", 80000, "INCOME");
      seed("income", "Receita de janeiro", "2026-02-01T02:59:59.999Z", 100000, "INCOME");
      seed("expense", 'Despesa de fevereiro; "teste"', "2026-02-01T03:00:00Z", 20000, "EXPENSE");
      seed("after", "Fora depois", "2026-02-04T03:00:00Z", 90000, "EXPENSE");
      for (let number = 1; number <= 125; number += 1) {
        const key = String(number).padStart(3, "0");
        seed(key, `Despesa ${key}`, "2026-03-10T12:00:00Z", 1000, "EXPENSE");
      }
      await batch.commit();
    });
  } finally {
    await emulator.cleanup();
  }

  await page.goto("/app/reports");
  await page.getByRole("button", { name: "Personalizado" }).click();
  const indicators = page.getByRole("region", { name: "Indicadores de relatorio" });
  const table = page.getByRole("table");
  async function downloadCsv(filename: string) {
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "CSV", exact: true }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toBe(filename);
    return (await readFile(await file.path(), "utf8")).split("\n");
  }

  await page.getByLabel("Data inicial").fill("2026-01-28");
  await page.getByLabel("Data final").fill("2026-02-03");
  await expect(indicators.getByText("R$ 1.000,00", { exact: true })).toBeVisible();
  await expect(indicators.getByText("R$ 200,00", { exact: true }).first()).toBeVisible();
  await expect(indicators.getByText("R$ 800,00", { exact: true })).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(3);
  expect(await downloadCsv("fincontrol-relatorio-2026-01-28-2026-02-03.csv")).toEqual([
    '"Data";"Tipo";"Descricao";"Valor"',
    '"01/02/2026";"EXPENSE";"Despesa de fevereiro; ""teste""";"200,00"',
    '"31/01/2026";"INCOME";"Receita de janeiro";"1000,00"',
  ]);

  await page.getByLabel("Data inicial").fill("2026-03-10");
  await expect(page.getByRole("button", { name: "CSV", exact: true })).toBeDisabled();
  await page.getByLabel("Data final").fill("2026-03-10");
  await expect(indicators.getByText("R$ 1.250,00", { exact: true }).first()).toBeVisible();
  await expect(table.getByRole("row")).toHaveCount(26);
  await expect(table.getByText("Despesa 125", { exact: true })).toBeVisible();
  const marchCsv = "fincontrol-relatorio-2026-03-10-2026-03-10.csv";
  const [header, ...rows] = await downloadCsv(marchCsv);
  expect(header).toBe('"Data";"Tipo";"Descricao";"Valor"');
  expect(rows).toEqual(Array.from({ length: 125 }, (_, index) =>
    `"10/03/2026";"EXPENSE";"Despesa ${String(125 - index).padStart(3, "0")}";"10,00"`));

  await page.getByRole("button", { name: "Próxima" }).click();
  await expect(table.getByText("Despesa 100", { exact: true })).toBeVisible();
  await expect(table.getByText("Despesa 125", { exact: true })).toHaveCount(0);
  expect(await downloadCsv(marchCsv)).toEqual([header, ...rows]);
});
