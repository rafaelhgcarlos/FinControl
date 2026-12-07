import { ArrowDown, ArrowLeftRight, ArrowRight, CalendarDays, Landmark } from "lucide-react";
import { Link } from "react-router-dom";
import { Brand } from "../components/Brand";
import { Button } from "../components/Button";
import { LandingDemo } from "../features/landing/LandingDemo";

const demoId = "demonstracao";
const demoHref = `#${demoId}`;
const contentWidth = "mx-auto max-w-7xl px-4 sm:px-8";
const steps = [
  { Icon: Landmark, title: "Cadastre sua primeira conta", text: "Dê um nome à conta e informe o saldo que você tem hoje." },
  { Icon: ArrowLeftRight, title: "Registre uma movimentação", text: "Anote um salário, um adiantamento, a renda de um trabalho ou uma despesa do dia." },
  { Icon: CalendarDays, title: "Consulte o calendário", text: "Veja em que dia vencem as faturas e os próximos compromissos." },
];

function focusDemo() {
  document.getElementById(demoId)?.focus({ preventScroll: true });
}

export function LandingPage() {
  return (
    <div className="min-h-screen bg-canvas text-foreground">
      <header>
        <nav aria-label="Acesso" className="mx-auto flex min-h-[4.5rem] max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-8">
          <Link className="landing-nav-brand inline-flex min-h-11 shrink-0 items-center rounded-control" to="/"><Brand /></Link>
          <div className="flex items-center gap-1.5 sm:gap-3">
            <a className="mr-2 hidden min-h-11 items-center rounded-control px-2 text-sm font-bold text-muted-foreground hover:text-foreground lg:inline-flex" href={demoHref} onClick={focusDemo}>
              Ver demonstração
            </a>
            <Button asChild className="whitespace-nowrap !px-2 sm:!px-4" variant="ghost"><Link to="/login">Entrar</Link></Button>
            <Button asChild className="whitespace-nowrap !px-2 sm:!px-4"><Link to="/register">Criar conta</Link></Button>
          </div>
        </nav>
      </header>

      <main>
        <section aria-labelledby="landing-title" className="landing-hero">
          <div className={`${contentWidth} grid items-center gap-7 py-8 sm:gap-9 sm:py-12 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1fr)] lg:gap-12 lg:py-14 xl:gap-20`}>
            <div className="min-w-0">
              <h1 className="text-[clamp(2.2rem,5.3vw,4.45rem)] font-bold leading-[1.06] tracking-[-0.06em]" id="landing-title">
                <span className="block text-balance">Quanto você tem hoje?</span> <span className="block text-balance text-accent">O que vence amanhã?</span>
              </h1>
              <p className="mt-4 max-w-[28rem] text-[0.975rem] leading-relaxed text-white/80 sm:mt-6 sm:text-lg">
                Acompanhe suas contas, confira a próxima fatura e veja para onde seu dinheiro foi.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 sm:mt-7">
                <Button asChild className="min-h-11 whitespace-nowrap px-3.5 focus-visible:ring-accent focus-visible:ring-offset-[#142421] sm:px-4">
                  <Link to="/register">Criar minha conta <ArrowRight size={16} aria-hidden="true" /></Link>
                </Button>
                <a className="inline-flex min-h-11 items-center gap-2 rounded-control px-1 text-sm font-bold text-white underline decoration-white/40 underline-offset-4 hover:text-accent focus-visible:ring-accent focus-visible:ring-offset-[#142421]" href={demoHref} onClick={focusDemo}>
                  Explorar demonstração <ArrowDown size={15} aria-hidden="true" />
                </a>
              </div>
            </div>
            <LandingDemo id={demoId} />
          </div>
        </section>

        <section aria-labelledby="getting-started" className={`${contentWidth} py-9 sm:py-14`}>
          <h2 className="text-3xl font-extrabold tracking-[-0.05em] sm:text-4xl" id="getting-started">Como começar</h2>
          <ol className="mt-5 grid gap-3 sm:mt-7 md:grid-cols-3">
            {steps.map(({ Icon, title, text }) => (
              <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-surface border border-border bg-surface p-4 shadow-surface sm:p-5" key={title}>
                <span className="grid h-10 w-10 place-items-center rounded-control bg-surface-subtle text-primary">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-extrabold leading-snug">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{text}</p>
                </div>
              </li>
            ))}
          </ol>
          <Button asChild className="mt-6">
            <Link to="/register">Criar minha conta <ArrowRight size={16} aria-hidden="true" /></Link>
          </Button>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className={`${contentWidth} flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4`}>
          <Link className="inline-flex min-h-11 items-center rounded-control" to="/"><Brand /></Link>
          <div className="flex gap-2">
            <Button asChild variant="ghost"><Link to="/login">Entrar</Link></Button>
            <Button asChild variant="ghost"><Link to="/register">Criar conta</Link></Button>
          </div>
        </div>
      </footer>
    </div>
  );
}
