import { Eye, EyeOff, Wallet } from "lucide-react";
import { useState } from "react";
import { formatCurrencyFromCents } from "../utils/money";

export function BalancePanel({ amount, detail, label, visibility }: {
  amount: number;
  detail: string;
  label: string;
  visibility?: { hidden: boolean; onToggle: () => void };
}) {
  const [locallyHidden, setLocallyHidden] = useState(false);
  const hidden = visibility?.hidden ?? locallyHidden;
  const toggle = visibility?.onToggle ?? (() => setLocallyHidden((current) => !current));
  const Icon = hidden ? EyeOff : Eye;
  return (
    <div className="balance-panel">
      <div className="relative z-10 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-semibold"><Wallet size={18} aria-hidden="true" />{label}</span>
        <button className="balance-toggle" aria-label={hidden ? "Mostrar saldo" : "Ocultar saldo"} aria-pressed={hidden} onClick={toggle} type="button"><Icon size={17} aria-hidden="true" /></button>
      </div>
      <div className="relative z-10 mt-5">
        <p className="balance-amount" aria-live="polite">{hidden ? "••••••" : formatCurrencyFromCents(amount)}</p>
        <p className="mt-2 text-xs font-medium text-white/75">{detail}</p>
      </div>
    </div>
  );
}
