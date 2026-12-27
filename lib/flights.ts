import type { TimetableRow } from "@/lib/avionio";
import type { BoardDayKey, BoardStatus, Direction, Flight, StatusFilter } from "@/lib/types";
import {
  isOperationalDelay,
  resolveLocalDate,
  toIso,
  zoneLabel,
} from "@/lib/time";

const PRESENTATION: Record<BoardStatus, { statusLabel: string; mark: string }> = {
  ontime: { statusLabel: "准点", mark: "●" },
  boarding: { statusLabel: "登机", mark: "▶" },
  delayed: { statusLabel: "延误", mark: "▲" },
  cancelled: { statusLabel: "取消", mark: "×" },
  retimed: { statusLabel: "调时", mark: "◆" },
  diverted: { statusLabel: "备降", mark: "↪" },
  unknown: { statusLabel: "未知", mark: "·" },
};

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "ontime", label: "准点" },
  { value: "boarding", label: "登机" },
  { value: "delayed", label: "延误" },
  { value: "cancelled", label: "取消" },
  { value: "retimed", label: "调时" },
  { value: "diverted", label: "备降" },
  { value: "unknown", label: "未知" },
];

export function statusFilterLabel(filter: StatusFilter): string {
  return STATUS_FILTERS.find((item) => item.value === filter)?.label ?? "全部";
}

export function matchesStatusFilter(flight: Pick<Flight, "statusLabel">, filter: StatusFilter): boolean {
  if (filter === "all") return true;
  return flight.statusLabel === statusFilterLabel(filter);
}

export function presentStatus(
  row: TimetableRow,
  delayed: boolean,
): { status: BoardStatus; statusLabel: string; mark: string; cancelled: boolean } {
  if (row.kind === "cancelled") {
    return { status: "cancelled", ...PRESENTATION.cancelled, cancelled: true };
  }
  if (row.kind === "retimed") {
    return { status: "retimed", ...PRESENTATION.retimed, cancelled: false };
  }
  if (row.kind === "diverted") {
    return { status: "diverted", ...PRESENTATION.diverted, cancelled: false };
  }
  if (row.kind === "boarding" && !delayed) {
    return { status: "boarding", ...PRESENTATION.boarding, cancelled: false };
  }
  if (delayed || (row.kind === "delayed" && delayed)) {
    return { status: "delayed", ...PRESENTATION.delayed, cancelled: false };
  }
  if (row.kind === "unknown" || row.kind === "other") {
    return { status: "unknown", ...PRESENTATION.unknown, cancelled: false };
  }
  return { status: "ontime", ...PRESENTATION.ontime, cancelled: false };
}

export function rowsToFlights(input: {
  rows: TimetableRow[];
  direction: Direction;
  airport: string;
  boardDate: string | null;
  offsetSeconds: number;
  nameFor: (iata: string, city: string) => string;
}): Flight[] {
  const zone = zoneLabel(input.offsetSeconds);
  const ranked = new Map<string, { flight: Flight; rank: number }>();

  for (const row of input.rows) {
    const localDate = resolveLocalDate(row.dateText, input.boardDate);
    const origin = input.direction === "departures" ? input.airport : row.counterpart;
    const destination = input.direction === "departures" ? row.counterpart : input.airport;
    const estimatedLabel =
      row.kind === "estimated" || row.kind === "delayed" || row.kind === "boarding" || row.kind === "retimed"
        ? row.statusClock
        : null;
    const actualLabel =
      row.kind === "departed" || row.kind === "landed" || row.kind === "arrived" ? row.statusClock : null;
    const delayed = isOperationalDelay(row.scheduledClock, estimatedLabel, actualLabel);
    const presentation = presentStatus(row, delayed);
    const scheduledAt = toIso(localDate, row.scheduledClock, input.offsetSeconds);
    const flight: Flight = {
      id: `${row.flight}|${scheduledAt}|${origin}|${destination}`,
      flight: row.flight,
      airline: row.airline,
      origin,
      destination,
      counterpart: row.counterpart,
      counterpartName: input.nameFor(row.counterpart, row.counterpartCity),
      scheduledAt,
      localDate,
      scheduledLabel: row.scheduledClock,
      estimatedLabel,
      actualLabel,
      zoneLabel: zone,
      gate: null,
      belt: null,
      terminal: null,
      detailPath: row.detailPath,
      status: presentation.status,
      statusLabel: presentation.statusLabel,
      mark: presentation.mark,
      delayed,
      cancelled: presentation.cancelled,
    };
    const rank = flightRank(row, estimatedLabel, actualLabel);
    const current = ranked.get(flight.id);
    if (!current || rank > current.rank) ranked.set(flight.id, { flight, rank });
  }

  return [...ranked.values()]
    .map((item) => item.flight)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.flight.localeCompare(b.flight));
}

export function flightsOnDate(flights: Flight[], date: string): Flight[] {
  return flights.filter((flight) => flight.localDate === date);
}

export function dayKeyLabel(day: BoardDayKey): string {
  if (day === "yesterday") return "昨日";
  if (day === "tomorrow") return "明日";
  return "当日";
}

function flightRank(row: TimetableRow, estimated: string | null, actual: string | null): number {
  if (actual) return 5;
  if (row.kind === "cancelled") return 4;
  if (estimated) return 3;
  if (row.kind === "scheduled") return 1;
  return 0;
}
