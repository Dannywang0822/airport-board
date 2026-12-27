import { airportProseLabel } from "@/lib/airports";
import type { BoardDayKey, Direction, StatusFilter } from "@/lib/types";
import { dayKeyLabel, statusFilterLabel } from "@/lib/flights";
import { shortDateLabel } from "@/lib/time";

export function emptySelectionMessage(input: {
  airport: string;
  direction: Direction;
  status: StatusFilter;
  peer: string;
  day?: BoardDayKey;
  date?: string;
}): string {
  const flow = input.direction === "departures" ? "出发" : "到达";
  const way = input.direction === "departures" ? "前往" : "来自";
  const place = airportProseLabel(input.airport);
  const when = dayPhrase(input.day, input.date);
  if (input.peer !== "all" && input.status === "all") {
    return `${place}${when}没有${way}${airportProseLabel(input.peer)}的航班。`;
  }
  if (input.peer !== "all") {
    const label = statusFilterLabel(input.status);
    return `${place}${when}${way}${airportProseLabel(input.peer)}的航班里，没有状态为「${label}」的记录。`;
  }
  if (input.status === "all") {
    return `${place}${when}没有${flow}航班。`;
  }
  return `${place}${when}没有状态为「${statusFilterLabel(input.status)}」的${flow}航班。`;
}

function dayPhrase(day: BoardDayKey | undefined, date: string | undefined): string {
  if (!day && !date) return "当日";
  const label = day ? dayKeyLabel(day) : "当日";
  return date ? `${label}（${shortDateLabel(date)}）` : label;
}
