import { Layers2 } from "lucide-react";

export function Brand() {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap text-[1.35rem] font-extrabold tracking-[-0.065em]">
      <span className="brand-mark"><Layers2 size={23} strokeWidth={2.5} aria-hidden="true" /></span>
      FinControl
    </span>
  );
}
