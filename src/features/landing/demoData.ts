type Category = "Casa" | "Alimentação" | "Transporte";
type InvoiceId = "aurora" | "horizonte";

type ExampleEntry = {
  id: string;
  label: string;
  amountInCents: number;
  day: number;
} & ({ kind: "expense"; category: Category; invoiceId?: InvoiceId } | { kind: "invoice-payment" });

const example = {
  month: "maio",
  monthNumber: "05",
  accounts: [
    { name: "Conta do dia a dia", amountInCents: 185_000 },
    { name: "Reserva", amountInCents: 65_000 },
  ],
  cards: [
    { id: "aurora", name: "Cartão Aurora", dueDay: 12 },
    { id: "horizonte", name: "Cartão Horizonte", dueDay: 25 },
  ] satisfies { id: InvoiceId; name: string; dueDay: number }[],
  categories: ["Casa", "Alimentação", "Transporte"] satisfies Category[],
  entries: [
    { id: "mercado", kind: "expense", label: "Mercado da Vila", day: 3, category: "Alimentação", invoiceId: "aurora", amountInCents: 16_500 },
    { id: "internet", kind: "expense", label: "Internet residencial", day: 5, category: "Casa", invoiceId: "aurora", amountInCents: 8_500 },
    { id: "padaria", kind: "expense", label: "Padaria da Praça", day: 6, category: "Alimentação", invoiceId: "horizonte", amountInCents: 5_500 },
    { id: "posto", kind: "expense", label: "Abastecimento", day: 9, category: "Transporte", invoiceId: "horizonte", amountInCents: 14_000 },
    { id: "condominio", kind: "expense", label: "Condomínio", day: 7, category: "Casa", amountInCents: 49_500 },
    { id: "transporte", kind: "expense", label: "Metrô e ônibus", day: 8, category: "Transporte", amountInCents: 6_000 },
    { id: "pagamento", kind: "invoice-payment", label: "Pagamento da fatura de abril", day: 2, amountInCents: 13_500 },
  ] satisfies ExampleEntry[],
};

function sumAmounts(entries: ReadonlyArray<{ amountInCents: number }>) {
  return entries.reduce((total, entry) => total + entry.amountInCents, 0);
}

const expenses = example.entries.filter((entry) => entry.kind === "expense");
const expenseTotalInCents = sumAmounts(expenses);
const invoices = example.cards.map((card) => {
  const items = expenses.filter((entry) => entry.invoiceId === card.id);
  return { ...card, items, amountInCents: sumAmounts(items) };
}).sort((a, b) => a.dueDay - b.dueDay);

export const landingDemo = {
  month: example.month,
  monthNumber: example.monthNumber,
  accounts: example.accounts,
  accountTotalInCents: sumAmounts(example.accounts),
  invoices,
  invoiceTotalInCents: sumAmounts(invoices),
  expenseTotalInCents,
  categories: example.categories.map((name) => {
    const items = expenses.filter((entry) => entry.category === name);
    const amountInCents = sumAmounts(items);
    return { name, items, amountInCents, share: amountInCents / expenseTotalInCents };
  }).sort((a, b) => b.amountInCents - a.amountInCents),
};
