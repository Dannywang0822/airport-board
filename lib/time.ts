const MONTHS: Record<string, number> = {
  Jan: 1,
  Feb: 2,
  Mar: 3,
  Apr: 4,
  May: 5,
  Jun: 6,
  Jul: 7,
  Aug: 8,
  Sep: 9,
  Oct: 10,
  Nov: 11,
  Dec: 12,
};

export function zoneLabel(offsetSeconds: number): string {
  const sign = offsetSeconds >= 0 ? "+" : "-";
  const abs = Math.abs(offsetSeconds);
  const hours = Math.floor(abs / 3600);
  const minutes = Math.floor((abs % 3600) / 60);
  if (minutes === 0) return `GMT${sign}${hours}`;
  return `GMT${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

export function offsetSuffix(offsetSeconds: number): string {
  const sign = offsetSeconds >= 0 ? "+" : "-";
  const abs = Math.abs(offsetSeconds);
  const hours = String(Math.floor(abs / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((abs % 3600) / 60)).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}

export function normalizeClock(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

export function resolveLocalDate(dateText: string, boardDate: string | null): string {
  const match = dateText.trim().match(/^(\d{1,2})\s+([A-Za-z]{3})$/);
  if (!match || !boardDate) return boardDate ?? "1970-01-01";
  const day = Number(match[1]);
  const monthKey = match[2].slice(0, 1).toUpperCase() + match[2].slice(1, 3).toLowerCase();
  const month = MONTHS[monthKey];
  if (!month) return boardDate;
  let year = Number(boardDate.slice(0, 4));
  const boardMonth = Number(boardDate.slice(5, 7));
  if (boardMonth === 12 && month === 1) year += 1;
  if (boardMonth === 1 && month === 12) year -= 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function toIso(localDate: string, clock: string, offsetSeconds: number): string {
  return `${localDate}T${clock}:00${offsetSuffix(offsetSeconds)}`;
}

export function clockMinutes(clock: string): number {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Positive when the compared clock is later than scheduled. Handles a post-midnight estimate. */
export function delayMinutes(scheduled: string, compared: string): number {
  let diff = clockMinutes(compared) - clockMinutes(scheduled);
  if (diff < -12 * 60) diff += 24 * 60;
  if (diff >= 24 * 60) diff -= 24 * 60;
  return diff;
}

export function isOperationalDelay(scheduled: string | null, estimated: string | null, actual: string | null): boolean {
  const compared = actual ?? estimated;
  if (!scheduled || !compared) return false;
  return delayMinutes(scheduled, compared) >= 15;
}

export function localParts(now: Date, offsetSeconds: number): { year: number; month: number; day: number; minutes: number } {
  const shifted = new Date(now.getTime() + offsetSeconds * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  };
}

export const BOARD_ZONE_OFFSET = 28800;

export const BOARD_DAY_KEYS = ["yesterday", "today", "tomorrow"] as const;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function calendarDate(now: Date, offsetSeconds: number): string {
  const local = localParts(now, offsetSeconds);
  return `${local.year}-${pad2(local.month + 1)}-${pad2(local.day)}`;
}

export function addCalendarDays(date: string, days: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function threeDayDates(
  now: Date,
  offsetSeconds: number = BOARD_ZONE_OFFSET,
): { yesterday: string; today: string; tomorrow: string } {
  const today = calendarDate(now, offsetSeconds);
  return {
    yesterday: addCalendarDays(today, -1),
    today,
    tomorrow: addCalendarDays(today, 1),
  };
}

export function shortDateLabel(date: string): string {
  return date.slice(5);
}

/** Avionio encodes the airport-local wall clock as if that clock were UTC. */
export function avionioWallTs(date: string, clock = "00:00"): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const hours = Number(clock.slice(0, 2));
  const minutes = Number(clock.slice(3, 5));
  return String(Date.UTC(year, month - 1, day, hours, minutes, 0));
}

export function dayStartMs(date: string, offsetSeconds: number): number {
  return Date.parse(`${date}T00:00:00${offsetSuffix(offsetSeconds)}`);
}

export function dayEndMs(date: string, offsetSeconds: number): number {
  return dayStartMs(addCalendarDays(date, 1), offsetSeconds) - 1;
}

export function instantOnCalendarDay(iso: string, date: string, offsetSeconds: number): boolean {
  const when = Date.parse(iso);
  if (Number.isNaN(when)) return false;
  return when >= dayStartMs(date, offsetSeconds) && when <= dayEndMs(date, offsetSeconds);
}

export function localDateOf(iso: string, offsetSeconds: number): string {
  const when = Date.parse(iso);
  if (Number.isNaN(when)) return dateFallback(iso);
  return calendarDate(new Date(when), offsetSeconds);
}

function dateFallback(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : "1970-01-01";
}

export function isBoardDayKey(value: string | null | undefined): value is (typeof BOARD_DAY_KEYS)[number] {
  return value === "yesterday" || value === "today" || value === "tomorrow";
}
