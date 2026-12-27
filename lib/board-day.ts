import type { BoardDayKey, BoardDaySlice, BoardPayload, Direction, Flight } from "@/lib/types";
import { BOARD_DAY_KEYS, isBoardDayKey, shortDateLabel, threeDayDates } from "@/lib/time";

export const BOARD_DAY_OPTIONS: { value: BoardDayKey; label: string }[] = [
  { value: "yesterday", label: "昨日" },
  { value: "today", label: "当日" },
  { value: "tomorrow", label: "明日" },
];

export function readBoardDay(value: string | null | undefined): BoardDayKey {
  return isBoardDayKey(value) ? value : "today";
}

export function daySlice(board: BoardPayload | null, day: BoardDayKey): BoardDaySlice {
  if (board?.days?.[day]) return board.days[day];
  const dates = board?.dates ?? threeDayDates(new Date(), board?.offsetSeconds ?? 28800);
  return {
    date: dates[day],
    departures: day === "today" ? board?.departures ?? [] : [],
    arrivals: day === "today" ? board?.arrivals ?? [] : [],
  };
}

export function dayFlights(board: BoardPayload | null, day: BoardDayKey, direction: Direction): Flight[] {
  const slice = daySlice(board, day);
  return direction === "departures" ? slice.departures : slice.arrivals;
}

export function dayOptionLabel(day: BoardDayKey, date: string | undefined): string {
  const label = BOARD_DAY_OPTIONS.find((item) => item.value === day)?.label ?? "当日";
  return date ? `${label} ${shortDateLabel(date)}` : label;
}

export function boardDayDates(board: BoardPayload | null, now: Date): { yesterday: string; today: string; tomorrow: string } {
  return board?.dates ?? threeDayDates(now, board?.offsetSeconds ?? 28800);
}

export function allBoardFlights(board: BoardPayload | null): Flight[] {
  if (!board) return [];
  if (board.days) {
    return BOARD_DAY_KEYS.flatMap((day) => [...board.days[day].departures, ...board.days[day].arrivals]);
  }
  return [...board.departures, ...board.arrivals];
}
