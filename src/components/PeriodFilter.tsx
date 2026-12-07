import { Input } from "./Input";
import { Button } from "./Button";
import { toSaoPauloDateKey } from "../utils/date";
import type { DashboardPeriod, PeriodPreset } from "../services/analyticsService";

const presets: Array<{ value: PeriodPreset; label: string }> = [
  { value: "today", label: "Hoje" },
  { value: "week", label: "Semana" },
  { value: "month", label: "Mês" },
  { value: "year", label: "Ano" },
  { value: "custom", label: "Personalizado" },
];

type PeriodFilterProps = {
  period: DashboardPeriod;
  onPresetChange: (preset: PeriodPreset) => void;
  onCustomChange: (startDate: Date, endDate: Date) => void;
};

export function PeriodFilter({ onCustomChange, onPresetChange, period }: PeriodFilterProps) {
  return (
    <div className="flex w-full flex-col gap-3 lg:w-auto">
      <div className="scrollbar-none flex w-full gap-1 overflow-x-auto rounded-control border border-border bg-surface p-1 sm:w-auto">
        {presets.map((preset) => (
          <Button
            key={preset.value}
            aria-pressed={period.preset === preset.value}
            className={`min-h-11 shrink-0 border-0 px-3 shadow-none ${period.preset === preset.value ? "" : "bg-transparent"}`}
            onClick={() => onPresetChange(preset.value)}
            variant={period.preset === preset.value ? "primary" : "ghost"}
          >
            {preset.label}
          </Button>
        ))}
      </div>
      {period.preset === "custom" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            aria-label="Data inicial"
            type="date"
            value={toSaoPauloDateKey(period.startDate)}
            onChange={(event) => { if (event.target.value) onCustomChange(new Date(`${event.target.value}T12:00:00-03:00`), period.endDate); }}
          />
          <Input
            aria-label="Data final"
            type="date"
            value={toSaoPauloDateKey(period.endDate)}
            onChange={(event) => { if (event.target.value) onCustomChange(period.startDate, new Date(`${event.target.value}T12:00:00-03:00`)); }}
          />
        </div>
      ) : null}
    </div>
  );
}
