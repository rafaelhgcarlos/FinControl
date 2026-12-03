import { ArrowDownLeft, ArrowRight, CalendarDays, CreditCard, Landmark } from "lucide-react";
import { Link } from "react-router-dom";
import { BalancePanel } from "../components/BalancePanel";
import { Brand } from "../components/Brand";
import { Button } from "../components/Button";

export function LandingPage() {
  return (
    <main className="min-h-screen bg-canvas text-foreground">
      <nav aria-label="Acesso" className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-5 sm:px-8">
        <Link to="/"><Brand /></Link>
        <div className="flex items-center gap-2 sm:gap-4">
          <Button asChild variant="ghost"><Link to="/login">Entrar</Link></Button>
          <Button asChild><Link to="/register">Criar conta</Link></Button>
        </div>
      </nav>
      <section className="landing-hero">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-5 py-14 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:gap-20 lg:py-24">
          <div>
            <h1 className="max-w-xl text-[clamp(2.75rem,6.4vw,5.75rem)] font-semibold leading-[1.02] tracking-[-0.075em]">Sua vida financeira <span className="text-accent">em um só lugar.</span></h1>
            <p className="mt-6 max-w-md text-base leading-relaxed text-white/75 sm:text-lg">Acompanhe suas contas, organize faturas e veja o que vence antes do próximo pagamento.</p>
            <Button asChild className="mt-8"><Link to="/register">Começar agora <ArrowRight size={17} aria-hidden="true" /></Link></Button>
          </div>
          <figure className="mx-auto w-full max-w-md rounded-[1.75rem] border border-white/15 bg-white/[0.07] p-3 shadow-overlay sm:p-5">
            <figcaption className="mb-3 flex items-center justify-between px-1 text-sm font-semibold">Visão geral <span className="text-xs font-normal text-white/65">Dados de exemplo</span></figcaption>
            <BalancePanel label="Saldo em contas" amount={468050} detail="2 contas ativas" />
            <div className="mt-3 rounded-surface bg-surface p-5 text-foreground">
              <h2 className="mb-2 text-sm font-bold">Movimentações</h2>
              {[
                { label: "Salário", value: "+ R$ 3.200,00", Icon: ArrowDownLeft },
                { label: "Fatura do cartão", value: "− R$ 740,00", Icon: CreditCard },
              ].map(({ label, value, Icon }) => <div key={label} className="flex items-center gap-3 border-t border-border py-3 text-sm first-of-type:border-0"><Icon className="text-muted-foreground" size={17} aria-hidden="true" /><span>{label}</span><strong className="ml-auto tabular-nums">{value}</strong></div>)}
            </div>
          </figure>
        </div>
      </section>
      <section aria-label="Recursos" className="mx-auto grid max-w-7xl gap-6 px-5 py-10 sm:px-8 md:grid-cols-3">
        {[
          { Icon: Landmark, title: "Contas e saldos", text: "Consulte suas contas e registre entradas, saídas e transferências." },
          { Icon: CreditCard, title: "Cartões e faturas", text: "Acompanhe compras parceladas e o vencimento de cada cartão." },
          { Icon: CalendarDays, title: "Calendário financeiro", text: "Veja os compromissos e as recorrências de cada mês." },
        ].map(({ Icon, title, text }) => <div key={title} className="border-t border-border pt-5"><Icon size={22} className="mb-4 text-success" aria-hidden="true" /><h2 className="font-bold">{title}</h2><p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">{text}</p></div>)}
      </section>
    </main>
  );
}
