import { Banknote, ChartNoAxesColumnIncreasing, ChevronRight, CreditCard, Landmark, LayoutDashboard } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Badge } from "../../components/Badge";
import { BalancePanel } from "../../components/BalancePanel";
import { Tabs } from "../../components/ui/Tabs";
import { cn } from "../../utils/cn";
import { formatCurrencyFromCents } from "../../utils/money";
import { landingDemo as demo } from "./demoData";

const tabs = [
  { value: "accounts", label: "Contas", icon: <Landmark size={15} aria-hidden="true" /> },
  { value: "invoices", label: "Faturas", icon: <CreditCard size={15} aria-hidden="true" /> },
  { value: "spending", label: "Gastos", icon: <ChartNoAxesColumnIncreasing size={15} aria-hidden="true" /> },
] as const;

type DemoTab = typeof tabs[number]["value"];

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });
const selectionClass = "w-full rounded-control border px-3 text-left motion-safe:transition-colors";
const selectedClass = "border-primary/60 bg-surface-subtle";
const unselectedClass = "border-border hover:bg-surface-subtle";

export function LandingDemo({ id }: { id: string }) {
  const tabId = useId();
  const [tab, setTab] = useState<DemoTab>("accounts");
  const [hidden, setHidden] = useState(false);
  const [invoiceIndex, setInvoiceIndex] = useState(0);
  const [categoryIndex, setCategoryIndex] = useState(0);
  const invoice = demo.invoices[invoiceIndex];
  const category = demo.categories[categoryIndex];

  const panels: Record<DemoTab, ReactNode> = {
    accounts: (
      <>
        <BalancePanel
          amount={demo.accountTotalInCents}
          detail={`${demo.accounts.length} contas manuais`}
          label="Saldo em contas"
          visibility={{ hidden, onToggle: () => setHidden((current) => !current) }}
        />
        <div className="rounded-surface border border-border px-3 sm:px-4">
          <h3 className="pt-3 text-sm font-extrabold">Minhas contas</h3>
          <ul className="divide-y divide-border">
            {demo.accounts.map((account, index) => {
              const Icon = index === 0 ? Landmark : Banknote;
              return (
                <li className="flex min-h-14 items-center gap-2.5 py-2" key={account.name}>
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-subtle text-primary">
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-semibold">{account.name}</span>
                  <Amount value={hidden ? null : account.amountInCents} />
                </li>
              );
            })}
          </ul>
        </div>
      </>
    ),
    invoices: (
      <>
        <PanelHeading title={`Faturas de ${demo.month}`} label="Em aberto" amount={demo.invoiceTotalInCents} />
        <div className="grid gap-2" role="group" aria-label="Escolher fatura">
          {demo.invoices.map((item, index) => (
            <button
              aria-controls={`${tabId}-invoice-detail`}
              aria-pressed={index === invoiceIndex}
              className={cn(selectionClass, "flex min-h-14 items-center gap-2 py-2", index === invoiceIndex ? selectedClass : unselectedClass)}
              key={item.id}
              onClick={() => setInvoiceIndex(index)}
              type="button"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface-subtle text-primary">
                <CreditCard size={16} aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-bold leading-tight">{item.name}</span>
                <span className="text-xs text-muted-foreground">Vence em {formatExampleDay(item.dueDay)}</span>
                {index === 0 ? <Badge className="px-1.5 py-0.5 text-[10px] leading-tight" variant="warning">Primeiro vencimento</Badge> : null}
              </span>
              <Amount value={item.amountInCents} />
              <ChevronRight className="hidden shrink-0 text-muted-foreground sm:block" size={16} aria-hidden="true" />
            </button>
          ))}
        </div>
        <MovementDetails id={`${tabId}-invoice-detail`} title={`Itens do ${invoice.name}`} items={invoice.items} />
      </>
    ),
    spending: (
      <>
        <PanelHeading title={`Gastos de ${demo.month}`} label="Total do mês" amount={demo.expenseTotalInCents} />
        <div className="grid gap-2" role="group" aria-label="Escolher categoria">
          {demo.categories.map((item, index) => (
            <button
              aria-controls={`${tabId}-category-detail`}
              aria-pressed={index === categoryIndex}
              className={cn(selectionClass, "grid min-h-12 gap-1.5 py-2", index === categoryIndex ? selectedClass : unselectedClass)}
              key={item.name}
              onClick={() => setCategoryIndex(index)}
              type="button"
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <span className="text-sm font-bold">{item.name}</span>
                <span className="flex items-baseline gap-2">
                  <Amount value={item.amountInCents} />
                  <span className="min-w-8 text-right text-xs tabular-nums text-muted-foreground">{percent.format(item.share)}</span>
                </span>
              </span>
              <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-border/80">
                <span className={cn("block h-full rounded-full", index === categoryIndex ? "bg-primary" : "bg-muted-foreground")} style={{ width: `${item.share * 100}%` }} />
              </span>
            </button>
          ))}
        </div>
        <MovementDetails id={`${tabId}-category-detail`} title={`Lançamentos de ${category.name}`} items={category.items} />
      </>
    ),
  };

  return (
    <section
      aria-labelledby={`${id}-titulo`}
      className="landing-preview min-w-0 scroll-mt-4 rounded-[1.5rem] border border-border bg-surface p-3 text-foreground shadow-overlay focus-visible:ring-accent focus-visible:ring-offset-[#142421] sm:p-5"
      id={id}
      tabIndex={-1}
    >
      <header className="mb-3 flex min-h-10 items-center justify-between gap-2 sm:mb-4">
        <h2 className="flex items-center gap-2 text-sm font-extrabold sm:text-base" id={`${id}-titulo`}>
          <LayoutDashboard className="shrink-0 text-primary" size={18} aria-hidden="true" />
          Demonstração
        </h2>
        <Badge className="shrink-0 text-[11px]">Dados de exemplo</Badge>
      </header>
      <Tabs active={tab} ariaLabel="Explore o FinControl" className="landing-preview-tabs grid grid-cols-3 gap-1 rounded-control bg-surface-subtle p-1" idPrefix={tabId} items={tabs} onChange={setTab} />
      <div className="grid grid-cols-1 pt-3">
        {tabs.map(({ value }) => (
          <div
            aria-hidden={tab !== value}
            aria-labelledby={`${tabId}-tab-${value}`}
            className={cn("col-start-1 row-start-1 min-w-0 space-y-2.5 self-start", tab === value ? "landing-preview-reveal" : "invisible")}
            id={`${tabId}-panel-${value}`}
            key={value}
            role="tabpanel"
          >
            {panels[value]}
          </div>
        ))}
      </div>
    </section>
  );
}

function formatExampleDay(day: number) {
  return `${String(day).padStart(2, "0")}/${demo.monthNumber}`;
}

function Amount({ value }: { value: number | null }) {
  return <span className="shrink-0 whitespace-nowrap text-sm font-extrabold tabular-nums">{value === null ? "••••••" : formatCurrencyFromCents(value)}</span>;
}

function PanelHeading({ title, label, amount }: { title: string; label: string; amount: number }) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-2">
      <h3 className="text-lg font-extrabold tracking-tight">{title}</h3>
      <div className="grid shrink-0 text-right">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Amount value={amount} />
      </div>
    </div>
  );
}

function MovementDetails({ id, title, items }: { id: string; title: string; items: ReadonlyArray<{ id: string; day: number; label: string; amountInCents: number }> }) {
  return (
    <section aria-live="polite" aria-labelledby={`${id}-title`} className="rounded-surface border border-border bg-surface-subtle/50 px-3 py-2.5" id={id}>
      <div className="landing-preview-reveal" key={title}>
        <h4 className="text-xs font-extrabold" id={`${id}-title`}>{title}</h4>
        <ul className="mt-1 divide-y divide-border">
          {items.map((item) => (
            <li className="flex items-center gap-2 py-1.5" key={item.id}>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{formatExampleDay(item.day)}</span>
              <span className="min-w-0 flex-1 text-xs font-medium">{item.label}</span>
              <Amount value={item.amountInCents} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
