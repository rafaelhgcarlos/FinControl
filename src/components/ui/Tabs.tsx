import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "../../utils/cn";

export type TabItem<T extends string> = { label: string; value: T; icon?: ReactNode };

export function Tabs<T extends string>({ active, ariaLabel, items, onChange, idPrefix, className }: {
  active: T;
  ariaLabel: string;
  items: ReadonlyArray<TabItem<T>>;
  onChange: (value: T) => void;
  idPrefix?: string;
  className?: string;
}) {
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number;
    switch (event.key) {
      case "ArrowLeft": nextIndex = (index + items.length - 1) % items.length; break;
      case "ArrowRight": nextIndex = (index + 1) % items.length; break;
      case "Home": nextIndex = 0; break;
      case "End": nextIndex = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[nextIndex]?.focus();
    onChange(items[nextIndex].value);
  }

  return (
    <div aria-label={ariaLabel} className={className ?? "grid grid-cols-2 gap-2 border-b border-border pb-3 sm:flex sm:overflow-x-auto"} role="tablist">
      {items.map((item, index) => (
        <button
          aria-controls={idPrefix ? `${idPrefix}-panel-${item.value}` : undefined}
          aria-selected={active === item.value}
          className={cn(
            "inline-flex min-h-11 items-center justify-center rounded-control py-2 text-sm motion-safe:transition-colors",
            item.icon ? "gap-1.5 px-2 font-semibold" : "px-3 font-medium",
            active === item.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-surface-subtle hover:text-foreground",
          )}
          id={idPrefix ? `${idPrefix}-tab-${item.value}` : undefined}
          key={item.value}
          onClick={() => onChange(item.value)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          role="tab"
          tabIndex={active === item.value ? 0 : -1}
          type="button"
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}
