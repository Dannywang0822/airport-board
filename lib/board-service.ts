import { counterpartName, findAirport } from "@/lib/airports";
import { parseFlightFacts, parseTimetable, type TimetablePage, type TimetableRow } from "@/lib/avionio";
import { rowsToFlights } from "@/lib/flights";
import { remainingHorizon, zoneLabel } from "@/lib/time";
import type { BoardPayload, Direction, Flight } from "@/lib/types";

const SOURCE = "Avionio 公开航班时刻";
const USER_AGENT = "dannywang-airport-board/1.0 (+https://dannywang.cloud)";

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

const boardCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<BoardPayload>>();
const detailCache = new Map<string, DetailCacheEntry>();

function numberEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function refreshMs(): number {
  return numberEnv("BOARD_REFRESH_SECONDS", 75, 45, 600) * 1000;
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

export async function getBoard(iata: string): Promise<BoardPayload> {
  const code = iata.trim().toUpperCase();
  if (!findAirport(code)) return emptyPayload(code, "不在民用运输机场列表里");
  const cached = boardCache.get(code);
  if (cached && Date.now() - cached.storedAt < refreshMs()) return cached.payload;
  const existing = inflight.get(code);
  if (existing) return existing;

  const task = buildBoard(code)
    .then((payload) => {
      boardCache.set(code, { storedAt: Date.now(), payload });
      trimCache();
      return payload;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "上游请求失败";
      if (cached) {
        return {
          ...cached.payload,
          stale: true,
          error: `暂时连不上航班数据，仍显示 ${formatStamp(cached.payload.fetchedAt, cached.payload.zoneLabel)} 的班表。${message}`,
        };
      }
      return emptyPayload(code, `暂时拿不到航班数据，不会编造班次。${message}`);
    })
    .finally(() => {
      inflight.delete(code);
    });

  inflight.set(code, task);
  return task;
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

export function healthSnapshot(): { ok: true; refreshSeconds: number; source: string } {
  return { ok: true, refreshSeconds: refreshMs() / 1000, source: SOURCE };
}
