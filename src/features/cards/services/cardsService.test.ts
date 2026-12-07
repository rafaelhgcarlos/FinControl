import { describe, expect, it } from "vitest";
import { buildInvoiceDates, resolveInvoiceCycleDate, splitPurchaseIntoInstallments } from "./cardsCalculations";
import { toSaoPauloDateKey } from "../../../utils/date";

describe("splitPurchaseIntoInstallments", () => {
  it("mantem a soma das parcelas igual ao total da compra", () => {
    const installments = splitPurchaseIntoInstallments(10_000, 3);

    expect(installments).toEqual([3334, 3333, 3333]);
    expect(installments.reduce((total, amount) => total + amount, 0)).toBe(10_000);
  });
});

describe("card invoice date calculations", () => {
  it("move a compra para o ciclo seguinte quando passa do fechamento", () => {
    expect(resolveInvoiceCycleDate(new Date("2026-08-11T12:00:00"), 10).getMonth()).toBe(8);
  });

  it("calcula fechamento e vencimento com meses de tamanhos diferentes", () => {
    const dates = buildInvoiceDates(new Date("2026-02-01T12:00:00"), 31, 5);

    expect(dates.cycleKey).toBe("2026-02");
    expect(dates.closingDate.getDate()).toBe(28);
    expect(dates.dueDate.getMonth()).toBe(2);
    expect(dates.dueDate.getDate()).toBe(5);
  });

  it("mantém a compra de 31 de janeiro no ciclo seguinte sem pular fevereiro", () => {
    const cycle = resolveInvoiceCycleDate(new Date("2027-01-31T23:59:00-03:00"), 25);
    const invoice = buildInvoiceDates(cycle, 25, 31);
    expect(invoice.cycleKey).toBe("2027-02");
    expect(toSaoPauloDateKey(invoice.closingDate)).toBe("2027-02-25");
    expect(toSaoPauloDateKey(invoice.dueDate)).toBe("2027-02-28");
    expect(invoice.dueDate.toISOString()).toBe("2027-03-01T02:59:59.999Z");
  });
});
