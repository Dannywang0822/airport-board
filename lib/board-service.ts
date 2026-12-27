import { createHash } from "node:crypto";
import { counterpartName, findAirport } from "@/lib/airports";
import { parseFlightFacts, parseTimetable, type TimetablePage, type TimetableRow } from "@/lib/avionio";
import { rowsToFlights } from "@/lib/flights";
import { remainingHorizon, zoneLabel } from "@/lib/time";
import type { BoardPayload, Direction, Flight } from "@/lib/types";

const SOURCE = "Avionio 公开航班时刻";
const USER_AGENT = "dannywang-airport-board/1.0 (+https://dannywang.cloud)";
const WATCH_MS = 3 * 60 * 1000;
const BACKGROUND_TICK_MS = 5_000;
const MAX_CONCURRENT_BUILDS = 2;

type CacheEntry = {
  storedAt: number;
  payload: BoardPayload;
};

type DetailCacheEntry = {
  storedAt: number;
  gate: string | null;
  belt: string | null;
  terminal: string | null;
  failed: boolean;
};

type BoardTestConfig = {
  refreshMs?: number;
  forceCooldownMs?: number;
  watchMs?: number;
  now?: () => number;
  background?: boolean;
};

const boardCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<BoardPayload>>();
const detailCache = new Map<string, DetailCacheEntry>();
const watched = new Map<string, number>();
const lastRefreshError = new Map<string, string>();
let testConfig: BoardTestConfig | null = null;
let backgroundTimer: ReturnType<typeof setInterval> | null = null;
let activeBuilds = 0;
const buildWaiters: Array<() => void> = [];

function numberEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function nowMs(): number {
  return testConfig?.now?.() ?? Date.now();
}

function refreshMs(): number {
  if (testConfig?.refreshMs != null) return testConfig.refreshMs;
  return numberEnv("BOARD_REFRESH_SECONDS", 75, 45, 600) * 1000;
}

function forceCooldownMs(): number {
  if (testConfig?.forceCooldownMs != null) return testConfig.forceCooldownMs;
  return numberEnv("BOARD_FORCE_COOLDOWN_SECONDS", 20, 10, 120) * 1000;
}

function watchMs(): number {
  if (testConfig?.watchMs != null) return testConfig.watchMs;
  return WATCH_MS;
}

function backgroundEnabled(): boolean {
  if (testConfig?.background != null) return testConfig.background;
  return process.env.BOARD_BACKGROUND_REFRESH !== "0";
}

function pageLimit(): number {
  return numberEnv("BOARD_PAGE_LIMIT", 12, 1, 16);
}

function detailLimit(): number {
  return numberEnv("BOARD_DETAIL_LIMIT", 20, 0, 40);
}

function upstreamBase(): string {
  return (process.env.UPSTREAM_BASE || "https://www.avionio.com").replace(/\/$/, "");
}

function pageDelayMs(): number {
  return numberEnv("BOARD_UPSTREAM_DELAY_MS", 180, 0, 2000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en",
      },
    });
    if (!response.ok) {
      throw new Error(`上游返回 ${response.status}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

function directionUrl(iata: string, direction: Direction, ts: string | null, page: number | null): string {
  const base = `${upstreamBase()}/en/airport/${iata.toLowerCase()}/${direction}`;
  if (!ts || page == null) return base;
  return `${base}?ts=${encodeURIComponent(ts)}&page=${page}`;
}

async function loadDirection(iata: string, direction: Direction, now: Date): Promise<{ flights: Flight[]; partial: boolean; offsetSeconds: number }> {
  let partial = false;
  const firstHtml = await fetchText(directionUrl(iata, direction, null, null));
  const first = parseTimetable(firstHtml);
  if (!first.boardDate && first.rows.length === 0) {
    throw new Error("上游页面里没有航班表");
  }
  const pages: TimetablePage[] = [first];
  const ts = first.navTs;
  const seen = new Set(first.rows.map(rowKey));

  if (ts) {
    for (const page of [-1, -2]) {
      await sleep(pageDelayMs());
      try {
        const html = await fetchText(directionUrl(iata, direction, ts, page));
        const parsed = parseTimetable(html);
        if (parsed.rows.length === 0) break;
        pages.unshift(parsed);
        for (const row of parsed.rows) seen.add(rowKey(row));
      } catch {
        partial = true;
        break;
      }
    }
  }

  const horizon = remainingHorizon(now, first.offsetSeconds);
  let page = 1;
  let guard = 0;
  while (ts && page <= pageLimit() && guard < pageLimit()) {
    guard += 1;
    await sleep(pageDelayMs());
    let parsed: TimetablePage;
    try {
      parsed = parseTimetable(await fetchText(directionUrl(iata, direction, ts, page)));
    } catch {
      partial = true;
      break;
    }
    const fresh = parsed.rows.filter((row) => !seen.has(rowKey(row)));
    if (fresh.length === 0) break;
    for (const row of fresh) seen.add(rowKey(row));
    pages.push({ ...parsed, rows: fresh });
    const earliest = earliestInstant(fresh, parsed.boardDate ?? first.boardDate, first.offsetSeconds);
    if (earliest != null && earliest > horizon) break;
    if (parsed.nextPage == null || parsed.nextPage <= page) break;
    page = parsed.nextPage;
  }

  const rows = pages.flatMap((item) => item.rows);
  const flights = rowsToFlights({
    rows,
    direction,
    airport: iata,
    boardDate: first.boardDate,
    offsetSeconds: first.offsetSeconds,
    nameFor: counterpartName,
  }).filter((flight) => Date.parse(flight.scheduledAt) <= horizon);

  return { flights, partial, offsetSeconds: first.offsetSeconds };
}

function rowKey(row: TimetableRow): string {
  return `${row.flight}|${row.dateText}|${row.scheduledClock}|${row.counterpart}`;
}

function earliestInstant(rows: TimetableRow[], boardDate: string | null, offsetSeconds: number): number | null {
  const sample = rowsToFlights({
    rows,
    direction: "departures",
    airport: "XXX",
    boardDate,
    offsetSeconds,
    nameFor: (_iata, city) => city,
  });
  if (sample.length === 0) return null;
  return Date.parse(sample[0].scheduledAt);
}

async function enrich(flights: Flight[], now: Date): Promise<void> {
  const limit = detailLimit();
  if (limit === 0) return;
  const soon = flights
    .filter((flight) => {
      const when = Date.parse(flight.scheduledAt);
      const delta = when - now.getTime();
      const departure = flight.destination === flight.counterpart;
      const missing = departure ? !flight.gate : !flight.belt;
      return Boolean(flight.detailPath) && missing && delta >= -90 * 60 * 1000 && delta <= 4 * 60 * 60 * 1000;
    })
    .sort((a, b) => Math.abs(Date.parse(a.scheduledAt) - now.getTime()) - Math.abs(Date.parse(b.scheduledAt) - now.getTime()))
    .slice(0, limit);

  const deadline = Date.now() + 7000;
  let index = 0;
  async function worker(): Promise<void> {
    while (index < soon.length && Date.now() < deadline) {
      const flight = soon[index];
      index += 1;
      await applyDetail(flight);
    }
  }
  await Promise.all([worker(), worker()]);
}

async function applyDetail(flight: Flight): Promise<void> {
  if (!flight.detailPath) return;
  const cached = detailCache.get(flight.detailPath);
  const now = Date.now();
  if (cached && now - cached.storedAt < (cached.failed ? 5 : 10) * 60 * 1000) {
    if (!cached.failed) copyFacts(flight, cached);
    return;
  }
  try {
    const facts = parseFlightFacts(await fetchText(`${upstreamBase()}${flight.detailPath}`));
    const chosen = flight.destination === flight.counterpart ? facts.departure : facts.arrival;
    const entry: DetailCacheEntry = {
      storedAt: now,
      gate: chosen.gate,
      belt: chosen.belt,
      terminal: chosen.terminal,
      failed: false,
    };
    detailCache.set(flight.detailPath, entry);
    copyFacts(flight, entry);
  } catch {
    detailCache.set(flight.detailPath, {
      storedAt: now,
      gate: null,
      belt: null,
      terminal: null,
      failed: true,
    });
  }
}

function copyFacts(flight: Flight, facts: DetailCacheEntry): void {
  flight.gate = facts.gate;
  flight.belt = facts.belt;
  flight.terminal = facts.terminal;
}

function emptyPayload(iata: string, message: string): BoardPayload {
  const airport = findAirport(iata);
  return {
    airport: {
      iata,
      name: airport?.name ?? iata,
      province: airport?.province ?? "",
    },
    zoneLabel: "GMT+8",
    offsetSeconds: 28800,
    fetchedAt: new Date().toISOString(),
    stale: false,
    partial: false,
    error: message,
    source: SOURCE,
    departures: [],
    arrivals: [],
  };
}

async function buildBoard(iata: string): Promise<BoardPayload> {
  const airport = findAirport(iata);
  if (!airport) {
    return emptyPayload(iata, "不在民用运输机场列表里");
  }
  const now = new Date();
  const [departures, arrivals] = await Promise.all([
    loadDirection(iata, "departures", now),
    loadDirection(iata, "arrivals", now),
  ]);
  await enrich([...departures.flights, ...arrivals.flights], now);
  const offsetSeconds = departures.offsetSeconds || arrivals.offsetSeconds || 28800;
  return {
    airport: { iata: airport.iata, name: airport.name, province: airport.province },
    zoneLabel: zoneLabel(offsetSeconds),
    offsetSeconds,
    fetchedAt: now.toISOString(),
    stale: false,
    partial: departures.partial || arrivals.partial,
    error: null,
    source: SOURCE,
    departures: departures.flights,
    arrivals: arrivals.flights,
  };
}

export async function getBoard(iata: string, options?: { force?: boolean }): Promise<BoardPayload> {
  const code = iata.trim().toUpperCase();
  if (!findAirport(code)) return decorate(emptyPayload(code, "不在民用运输机场列表里"));
  markWatched(code);
  ensureBackground();

  const force = options?.force === true;
  const cached = boardCache.get(code);
  const age = cached ? nowMs() - cached.storedAt : Number.POSITIVE_INFINITY;

  if (force) {
    if (cached && age < forceCooldownMs()) {
      return decorate(staleOrFresh(code, cached.payload), { refreshLimited: true });
    }
    return decorate(await refreshAirport(code, cached));
  }

  if (cached && age < refreshMs()) {
    return decorate(staleOrFresh(code, cached.payload));
  }

  if (cached) {
    void refreshAirport(code, cached);
    return decorate(staleOrFresh(code, cached.payload), { refreshing: true });
  }

  return decorate(await refreshAirport(code, cached));
}

function markWatched(code: string): void {
  watched.set(code, nowMs());
}

function staleOrFresh(code: string, payload: BoardPayload): BoardPayload {
  const error = lastRefreshError.get(code);
  if (!error) return payload;
  return {
    ...payload,
    stale: true,
    error: `暂时连不上航班数据，仍显示 ${formatStamp(payload.fetchedAt, payload.zoneLabel)} 的班表。${error}`,
  };
}

async function refreshAirport(code: string, cached: CacheEntry | undefined): Promise<BoardPayload> {
  const existing = inflight.get(code);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(async () => {
      await acquireBuildSlot();
      try {
        const payload = await buildBoard(code);
        boardCache.set(code, { storedAt: nowMs(), payload });
        lastRefreshError.delete(code);
        trimCache();
        return payload;
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "上游请求失败";
        const latest = boardCache.get(code) ?? cached;
        if (latest) {
          lastRefreshError.set(code, message);
          return {
            ...latest.payload,
            stale: true,
            error: `暂时连不上航班数据，仍显示 ${formatStamp(latest.payload.fetchedAt, latest.payload.zoneLabel)} 的班表。${message}`,
          };
        }
        return emptyPayload(code, `暂时拿不到航班数据，不会编造班次。${message}`);
      } finally {
        releaseBuildSlot();
      }
    })
    .finally(() => {
      inflight.delete(code);
    });

  inflight.set(code, task);
  return task;
}

async function acquireBuildSlot(): Promise<void> {
  if (activeBuilds < MAX_CONCURRENT_BUILDS) {
    activeBuilds += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    buildWaiters.push(() => {
      activeBuilds += 1;
      resolve();
    });
  });
}

function releaseBuildSlot(): void {
  activeBuilds = Math.max(0, activeBuilds - 1);
  const next = buildWaiters.shift();
  if (next) next();
}

function decorate(payload: BoardPayload, extra?: Partial<BoardPayload>): BoardPayload {
  const code = payload.airport.iata;
  const cached = boardCache.get(code);
  const refreshing = extra?.refreshing ?? inflight.has(code);
  const nextRefreshAt = cached ? new Date(cached.storedAt + refreshMs()).toISOString() : null;
  const decorated: BoardPayload = {
    ...payload,
    ...extra,
    revision: revisionOf(payload),
    refreshSeconds: refreshMs() / 1000,
    forceCooldownSeconds: forceCooldownMs() / 1000,
    nextRefreshAt,
    refreshing,
    refreshLimited: extra?.refreshLimited ?? false,
  };
  return decorated;
}

export function revisionOf(payload: BoardPayload): string {
  const body = JSON.stringify({
    airport: payload.airport.iata,
    fetchedAt: payload.fetchedAt,
    stale: payload.stale,
    partial: payload.partial,
    error: payload.error,
    departures: payload.departures.map(flightRevision),
    arrivals: payload.arrivals.map(flightRevision),
  });
  return createHash("sha1").update(body).digest("hex").slice(0, 16);
}

function flightRevision(flight: Flight): string {
  return [
    flight.id,
    flight.statusLabel,
    flight.estimatedLabel ?? "",
    flight.actualLabel ?? "",
    flight.gate ?? "",
    flight.belt ?? "",
    flight.scheduledLabel,
  ].join("|");
}

function trimCache(): void {
  const entries = [...boardCache.entries()].sort((a, b) => a[1].storedAt - b[1].storedAt);
  while (entries.length > 12) {
    const oldest = entries.shift();
    if (oldest) boardCache.delete(oldest[0]);
  }
}

function formatStamp(iso: string, zone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return zone;
  const time = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${time} ${zone}`;
}

function ensureBackground(): void {
  if (!backgroundEnabled() || backgroundTimer) return;
  backgroundTimer = setInterval(() => {
    void refreshWatchedAirports();
  }, BACKGROUND_TICK_MS);
  backgroundTimer.unref?.();
}

async function refreshWatchedAirports(): Promise<void> {
  const now = nowMs();
  for (const [code, seenAt] of watched) {
    if (now - seenAt > watchMs()) {
      watched.delete(code);
      continue;
    }
    const cached = boardCache.get(code);
    if (cached && now - cached.storedAt < refreshMs()) continue;
    if (inflight.has(code)) continue;
    void refreshAirport(code, cached);
  }
}

function stopBackground(): void {
  if (!backgroundTimer) return;
  clearInterval(backgroundTimer);
  backgroundTimer = null;
}

export function healthSnapshot(): {
  ok: true;
  refreshSeconds: number;
  forceCooldownSeconds: number;
  source: string;
} {
  return {
    ok: true,
    refreshSeconds: refreshMs() / 1000,
    forceCooldownSeconds: forceCooldownMs() / 1000,
    source: SOURCE,
  };
}

export function configureBoardForTests(config: BoardTestConfig | null): void {
  testConfig = config;
}

export function resetBoardStateForTests(): void {
  boardCache.clear();
  inflight.clear();
  detailCache.clear();
  watched.clear();
  lastRefreshError.clear();
  activeBuilds = 0;
  buildWaiters.length = 0;
  stopBackground();
  testConfig = null;
}

export function boardRuntimeSnapshotForTests(): {
  cacheSize: number;
  inflight: number;
  watched: string[];
} {
  return {
    cacheSize: boardCache.size,
    inflight: inflight.size,
    watched: [...watched.keys()],
  };
}
