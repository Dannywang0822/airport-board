import { allBoardFlights } from "@/lib/board-day";
import type { BoardPayload, Flight } from "@/lib/types";

export const LIVE_POLL_MS = 10_000;
export const LIVE_REFRESHING_POLL_MS = 3_000;
export const LIVE_ERROR_POLL_MS = 12_000;
export const LIVE_ERROR_POLL_MAX_MS = 30_000;
export const FLASH_MS = 220;

export type LivePhase = "loading" | "live" | "refreshing" | "paused" | "hidden" | "error";

export function flightChangeKey(
  flight: Pick<Flight, "statusLabel" | "estimatedLabel" | "actualLabel" | "gate" | "belt" | "scheduledLabel">,
): string {
  return [
    flight.statusLabel,
    flight.estimatedLabel ?? "",
    flight.actualLabel ?? "",
    flight.gate ?? "",
    flight.belt ?? "",
    flight.scheduledLabel,
  ].join("|");
}

export function snapshotFlights(flights: Flight[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const flight of flights) map.set(flight.id, flightChangeKey(flight));
  return map;
}

export function detectChangedFlightIds(previous: Map<string, string>, flights: Flight[]): Set<string> {
  const changed = new Set<string>();
  if (previous.size === 0) return changed;
  for (const flight of flights) {
    const before = previous.get(flight.id);
    if (before && before !== flightChangeKey(flight)) changed.add(flight.id);
  }
  return changed;
}

export function livePhase(input: {
  hasBoard: boolean;
  loading: boolean;
  refreshing: boolean;
  liveEnabled: boolean;
  hidden: boolean;
  error: string | null;
}): LivePhase {
  if (input.refreshing) return "refreshing";
  if (input.error) return "error";
  if (!input.liveEnabled) return "paused";
  if (input.hidden) return "hidden";
  if (input.loading && !input.hasBoard) return "loading";
  return "live";
}

export function livePhaseLabel(phase: LivePhase): string {
  switch (phase) {
    case "loading":
      return "正在获取";
    case "refreshing":
      return "正在刷新";
    case "paused":
    case "hidden":
      return "已暂停";
    case "error":
      return "更新异常";
    default:
      return "实时更新中";
  }
}

export function nextPollDelayMs(input: {
  liveEnabled: boolean;
  hidden: boolean;
  refreshing: boolean;
  error: boolean;
  errorCount: number;
}): number | null {
  if (!input.liveEnabled || input.hidden) return null;
  if (input.refreshing) return LIVE_REFRESHING_POLL_MS;
  if (input.error) {
    const delay = LIVE_ERROR_POLL_MS * Math.max(1, input.errorCount);
    return Math.min(LIVE_ERROR_POLL_MAX_MS, delay);
  }
  return LIVE_POLL_MS;
}

export function secondsSince(iso: string, now: Date): number | null {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  return Math.max(0, Math.floor((now.getTime() - then) / 1000));
}

export function secondsUntil(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  return Math.max(0, Math.ceil((then - now.getTime()) / 1000));
}

export function formatBeijingStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function boardHasFlights(board: BoardPayload | null): boolean {
  return allBoardFlights(board).length > 0;
}

export function keepBoardOnFailure(board: BoardPayload | null): boolean {
  return Boolean(board && (boardHasFlights(board) || board.stale || !board.error));
}
