export const businessTimeZone = "America/Sao_Paulo";

const businessDateFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit", month: "2-digit", year: "numeric", timeZone: businessTimeZone,
});
const businessOffsetFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: businessTimeZone, timeZoneName: "longOffset",
});

export function toSaoPauloDateKey(date: Date) {
  return businessDateFormatter.format(date);
}

export function saoPauloDayStart(key: string) {
  const midnight = new Date(`${key}T00:00:00Z`);
  const noon = new Date(`${key}T12:00:00Z`);
  const midnights = [midnight, noon].map((sample) => {
    const offset = businessOffsetFormatter.formatToParts(sample).find((part) => part.type === "timeZoneName")?.value.slice(3) || "Z";
    return Date.parse(`${key}T00:00:00${offset}`);
  });
  // Nas mudanças históricas à meia-noite em São Paulo, o maior instante é o início real do dia.
  return new Date(Math.max(...midnights));
}

export function saoPauloDayRange(startKey: string, endKey: string) {
  const nextDay = new Date(`${endKey}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return {
    startDate: saoPauloDayStart(startKey),
    endDate: new Date(saoPauloDayStart(nextDay.toISOString().slice(0, 10)).getTime() - 1),
  };
}

export function saoPauloMonthRange(year: number, monthIndex: number) {
  const month = String(monthIndex + 1).padStart(2, "0");
  const next = monthIndex === 11 ? `${year + 1}-01` : `${year}-${String(monthIndex + 2).padStart(2, "0")}`;
  return { startDate: saoPauloDayStart(`${year}-${month}-01`), endDate: new Date(saoPauloDayStart(`${next}-01`).getTime() - 1) };
}

export function formatDatePtBr(date: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeZone: businessTimeZone,
  }).format(date);
}

export function toDateInputValue(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function endOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

export function startOfWeek(date: Date) {
  const day = date.getDay();
  const diff = day === 0 ? 6 : day - 1;
  const start = startOfDay(date);
  start.setDate(start.getDate() - diff);
  return start;
}

export function endOfWeek(date: Date) {
  const end = endOfDay(startOfWeek(date));
  end.setDate(end.getDate() + 6);
  return end;
}

export function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function endOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
}

export function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function startOfYear(date: Date) {
  return new Date(date.getFullYear(), 0, 1);
}

export function endOfYear(date: Date) {
  return new Date(date.getFullYear(), 11, 31, 23, 59, 59, 999);
}

export function monthShortLabel(date: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    timeZone: businessTimeZone,
  }).format(date);
}
