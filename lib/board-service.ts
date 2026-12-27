import { createHash } from "node:crypto";
import { counterpartName, findAirport } from "@/lib/airports";
import { parseFlightFacts, parseTimetable, type TimetablePage, type TimetableRow } from "@/lib/avionio";
import { flightsOnDate, rowsToFlights } from "@/lib/flights";
import {
  BOARD_DAY_KEYS,
  avionioWallTs,
  resolveLocalDate,
  threeDayDates,
  zoneLabel,
} from "@/lib/time";
import type { BoardDayKey, BoardDaySlice, BoardPayload, Direction, Flight } from "@/lib/types";

const SOURCE = "Avionio 公开航班时刻";
const USER_AGENT = "dannywang-airport-board/1.0 (+https://dannywang.cloud)";
const WATCH_MS = 3 * 60 * 1000;
const BACKGROUND_TICK_MS = 5_000;
const MAX_CONCURRENT_BUILDS = 2;
const YESTERDAY_REFRESH_MS = 10 * 60 * 1000;
const TOMORROW_REFRESH_MS = 5 * 60 * 1000;

type DayCache = {
  storedAt: number;
  slice: BoardDaySlice;
  partial: boolean;
  offsetSeconds: number;
};

type CacheEntry = {
  storedAt: number;
  payload: BoardPayload;
  days: Partial<Record<BoardDayKey, DayCache>>;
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
  yesterdayRefreshMs?: number;
  tomorrowRefreshMs?: number;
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

function yesterdayRefreshMs(): number {
  if (testConfig?.yesterdayRefreshMs != null) return testConfig.yesterdayRefreshMs;
  return numberEnv("BOARD_YESTERDAY_REFRESH_SECONDS", YESTERDAY_REFRESH_MS / 1000, 75, 3600) * 1000;
}

function tomorrowRefreshMs(): number {
  if (testConfig?.tomorrowRefreshMs != null) return testConfig.tomorrowRefreshMs;
  return numberEnv("BOARD_TOMORROW_REFRESH_SECONDS", TOMORROW_REFRESH_MS / 1000, 75, 3600) * 1000;
}

function dayRefreshMs(day: BoardDayKey): number {
  if (day === "yesterday") return yesterdayRefreshMs();
  if (day === "tomorrow") return tomorrowRefreshMs();
  return refreshMs();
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
  return numberEnv("BOARD_PAGE_LIMIT", 40, 1, 48);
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
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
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
    } catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(250 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("上游请求失败");
}

function directionUrl(iata: string, direction: Direction, ts: string, page: number | null): string {
  const base = `${upstreamBase()}/en/airport/${iata.toLowerCase()}/${direction}`;
  if (page == null || page === 0) return `${base}?ts=${encodeURIComponent(ts)}`;
  return `${base}?ts=${encodeURIComponent(ts)}&page=${page}`;
}

const DAY_FILL_CLOCKS = ["06:00", "12:00", "18:00", "23:00"];

async function loadDayDirection(
  iata: string,
  direction: Direction,
  date: string,
): Promise<{ flights: Flight[]; partial: boolean; offsetSeconds: number }> {
  const first = await fetchTimetablePage(iata, direction, date, "00:00", null);
  if (!first.boardDate && first.rows.length === 0) {
    throw new Error("上游页面里没有航班表");
  }
  const pages: TimetablePage[] = [first];
  const seen = new Set(first.rows.map(rowKey));
  let partial = await paginateDay(iata, direction, date, "00:00", first, pages, seen);

  if (!dayCoveredThroughEnd(pages, date) && lastClockOnDate(pages, date) < "23:00") {
    for (const clock of DAY_FILL_CLOCKS) {
      if (lastClockOnDate(pages, date) >= clock) continue;
      await sleep(pageDelayMs());
      let anchor: TimetablePage;
      try {
        anchor = await fetchTimetablePage(iata, direction, date, clock, null);
      } catch {
        partial = true;
        break;
      }
      const fresh = anchor.rows.filter((row) => !seen.has(rowKey(row)));
      if (fresh.length === 0) continue;
      for (const row of fresh) seen.add(rowKey(row));
      pages.push({ ...anchor, rows: fresh });
      partial = (await paginateDay(iata, direction, date, clock, anchor, pages, seen)) || partial;
      if (dayCoveredThroughEnd(pages, date)) break;
    }
  }

  const rows = pages.flatMap((item) => item.rows);
  const flights = flightsOnDate(
    rowsToFlights({
      rows,
      direction,
      airport: iata,
      boardDate: first.boardDate ?? date,
      offsetSeconds: first.offsetSeconds,
      nameFor: counterpartName,
    }),
    date,
  );

  return { flights, partial, offsetSeconds: first.offsetSeconds };
}

async function fetchTimetablePage(
  iata: string,
  direction: Direction,
  date: string,
  clock: string,
  page: number | null,
): Promise<TimetablePage> {
  const ts = avionioWallTs(date, clock);
  return parseTimetable(await fetchText(directionUrl(iata, direction, ts, page)));
}

async function paginateDay(
  iata: string,
  direction: Direction,
  date: string,
  clock: string,
  start: TimetablePage,
  pages: TimetablePage[],
  seen: Set<string>,
): Promise<boolean> {
  let partial = false;
  let page = start.nextPage;
  let fetched = 0;
  while (page != null && fetched < pageLimit()) {
    if (pagePastDate(pages[pages.length - 1], date)) break;
    fetched += 1;
    await sleep(pageDelayMs());
    let parsed: TimetablePage;
    try {
      parsed = await fetchTimetablePage(iata, direction, date, clock, page);
    } catch {
      partial = true;
      break;
    }
    const fresh = parsed.rows.filter((row) => !seen.has(rowKey(row)));
    if (fresh.length === 0) {
      if (parsed.nextPage == null || parsed.nextPage <= page) break;
      page = parsed.nextPage;
      continue;
    }
    for (const row of fresh) seen.add(rowKey(row));
    pages.push({ ...parsed, rows: fresh });
    if (parsed.nextPage == null || parsed.nextPage <= page) break;
    page = parsed.nextPage;
  }
  if (page != null && fetched >= pageLimit() && !pagePastDate(pages[pages.length - 1], date)) {
    partial = true;
  }
  return partial;
}

function dayCoveredThroughEnd(pages: TimetablePage[], date: string): boolean {
  return pages.some((page) => pagePastDate(page, date));
}

function lastClockOnDate(pages: TimetablePage[], date: string): string {
  let latest = "00:00";
  for (const page of pages) {
    for (const row of page.rows) {
      if (resolveLocalDate(row.dateText, page.boardDate) === date && row.scheduledClock > latest) {
        latest = row.scheduledClock;
      }
    }
  }
  return latest;
}

function pagePastDate(page: TimetablePage, date: string): boolean {
  if (page.rows.length === 0) return true;
  const dates = page.rows.map((row) => resolveLocalDate(row.dateText, page.boardDate));
  return dates.some((item) => item > date) && dates.every((item) => item >= date);
}

function rowKey(row: TimetableRow): string {
  return `${row.flight}|${row.dateText}|${row.scheduledClock}|${row.counterpart}`;
}

async function loadDay(iata: string, date: string): Promise<DayCache> {
  const departures = await loadDayDirection(iata, "departures", date);
  const arrivals = await loadDayDirection(iata, "arrivals", date);
  return {
    storedAt: nowMs(),
    slice: {
      date,
      departures: departures.flights,
      arrivals: arrivals.flights,
    },
    partial: departures.partial || arrivals.partial,
    offsetSeconds: departures.offsetSeconds || arrivals.offsetSeconds || 28800,
  };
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

function emptyDays(dates: { yesterday: string; today: string; tomorrow: string }): BoardPayload["days"] {
  return {
    yesterday: { date: dates.yesterday, departures: [], arrivals: [] },
    today: { date: dates.today, departures: [], arrivals: [] },
    tomorrow: { date: dates.tomorrow, departures: [], arrivals: [] },
  };
}

function emptyPayload(iata: string, message: string): BoardPayload {
  const airport = findAirport(iata);
  const dates = threeDayDates(new Date(nowMs()));
  const days = emptyDays(dates);
  return {
    airport: {
      iata,
      name: airport?.name ?? iata,
      province: airport?.province ?? "",
    },
    zoneLabel: "GMT+8",
    offsetSeconds: 28800,
    fetchedAt: new Date(nowMs()).toISOString(),
    stale: false,
    partial: false,
    error: message,
    source: SOURCE,
    dates,
    days,
    departures: [],
    arrivals: [],
  };
}

function assemblePayload(
  iata: string,
  days: Partial<Record<BoardDayKey, DayCache>>,
  dates: { yesterday: string; today: string; tomorrow: string },
  fetchedAt: string,
): BoardPayload {
  const airport = findAirport(iata)!;
  const slices = emptyDays(dates);
  let partial = false;
  let offsetSeconds = 28800;
  for (const key of BOARD_DAY_KEYS) {
    const cached = days[key];
    if (!cached || cached.slice.date !== dates[key]) {
      partial = true;
      continue;
    }
    slices[key] = cached.slice;
    partial = partial || cached.partial;
    offsetSeconds = cached.offsetSeconds || offsetSeconds;
  }
  return {
    airport: { iata: airport.iata, name: airport.name, province: airport.province },
    zoneLabel: zoneLabel(offsetSeconds),
    offsetSeconds,
    fetchedAt,
    stale: false,
    partial,
    error: null,
    source: SOURCE,
    dates,
    days: slices,
    departures: slices.today.departures,
    arrivals: slices.today.arrivals,
  };
}

function currentDates(): { yesterday: string; today: string; tomorrow: string } {
  return threeDayDates(new Date(nowMs()));
}

function dayIsStale(entry: CacheEntry | undefined, day: BoardDayKey, dates: { yesterday: string; today: string; tomorrow: string }): boolean {
  const cached = entry?.days[day];
  if (!cached || cached.slice.date !== dates[day]) return true;
  return nowMs() - cached.storedAt >= dayRefreshMs(day);
}

function staleDays(entry: CacheEntry | undefined, force: boolean): BoardDayKey[] {
  const dates = currentDates();
  if (force || !entry) return [...BOARD_DAY_KEYS];
  return BOARD_DAY_KEYS.filter((day) => dayIsStale(entry, day, dates));
}

async function buildBoard(
  iata: string,
  daysToLoad: BoardDayKey[],
  previous?: CacheEntry,
): Promise<{ payload: BoardPayload; days: Partial<Record<BoardDayKey, DayCache>> }> {
  const airport = findAirport(iata);
  if (!airport) {
    return { payload: emptyPayload(iata, "不在民用运输机场列表里"), days: {} };
  }
  const now = new Date(nowMs());
  const dates = threeDayDates(now);
  const nextDays: Partial<Record<BoardDayKey, DayCache>> = { ...(previous?.days ?? {}) };

  for (const day of BOARD_DAY_KEYS) {
    const cached = nextDays[day];
    if (cached && cached.slice.date !== dates[day]) delete nextDays[day];
  }

  const loaded: BoardDayKey[] = [];
  let lastError: unknown;
  for (const day of daysToLoad) {
    try {
      nextDays[day] = await loadDay(iata, dates[day]);
      loaded.push(day);
    } catch (error) {
      lastError = error;
      if (!nextDays[day] || nextDays[day]?.slice.date !== dates[day]) {
        if (loaded.length === 0 && !previous) throw error;
      }
    }
  }

  if (loaded.length === 0) {
    throw lastError instanceof Error ? lastError : new Error("上游请求失败");
  }

  const assembled = assemblePayload(iata, nextDays, dates, now.toISOString());
  await enrich(
    [
      ...assembled.days.yesterday.departures,
      ...assembled.days.yesterday.arrivals,
      ...assembled.days.today.departures,
      ...assembled.days.today.arrivals,
      ...assembled.days.tomorrow.departures,
      ...assembled.days.tomorrow.arrivals,
    ],
    now,
  );
  assembled.departures = assembled.days.today.departures;
  assembled.arrivals = assembled.days.today.arrivals;
  return { payload: assembled, days: nextDays };
}

export async function getBoard(iata: string, options?: { force?: boolean }): Promise<BoardPayload> {
  const code = iata.trim().toUpperCase();
  if (!findAirport(code)) return decorate(emptyPayload(code, "不在民用运输机场列表里"));
  markWatched(code);
  ensureBackground();

  const force = options?.force === true;
  const cached = boardCache.get(code);
  const age = cached ? nowMs() - cached.storedAt : Number.POSITIVE_INFINITY;
  const needed = staleDays(cached, force);

  if (force) {
    if (cached && age < forceCooldownMs()) {
      return decorate(staleOrFresh(code, cached.payload), { refreshLimited: true });
    }
    return decorate(await refreshAirport(code, cached, needed));
  }

  if (cached && needed.length === 0) {
    return decorate(staleOrFresh(code, cached.payload));
  }

  if (cached) {
    void refreshAirport(code, cached, needed);
    return decorate(staleOrFresh(code, cached.payload), { refreshing: true });
  }

  return decorate(await refreshAirport(code, cached, needed));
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

async function refreshAirport(code: string, cached: CacheEntry | undefined, daysToLoad: BoardDayKey[]): Promise<BoardPayload> {
  const existing = inflight.get(code);
  if (existing) return existing;

  const task = Promise.resolve()
    .then(async () => {
      await acquireBuildSlot();
      try {
        const built = await buildBoard(code, daysToLoad.length > 0 ? daysToLoad : [...BOARD_DAY_KEYS], cached);
        const storedAt = nowMs();
        boardCache.set(code, { storedAt, payload: built.payload, days: built.days });
        lastRefreshError.delete(code);
        trimCache();
        return built.payload;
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
  const todayStoredAt = cached?.days.today?.storedAt ?? cached?.storedAt;
  const nextRefreshAt = todayStoredAt ? new Date(todayStoredAt + refreshMs()).toISOString() : null;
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
    dates: payload.dates,
    days: BOARD_DAY_KEYS.map((day) => ({
      date: payload.days[day].date,
      departures: payload.days[day].departures.map(flightRevision),
      arrivals: payload.days[day].arrivals.map(flightRevision),
    })),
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
    const needed = staleDays(cached, false);
    if (needed.length === 0) continue;
    if (inflight.has(code)) continue;
    void refreshAirport(code, cached, needed);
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
