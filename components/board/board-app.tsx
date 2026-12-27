"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AirportSelect, PeerSelect } from "@/components/board/airport-select";
import { FlightCards, FlightTable } from "@/components/board/flight-views";
import { LiveControls } from "@/components/board/live-controls";
import { Button } from "@/components/ui/button";
import { AIRPORTS, airportOptionLabel, airportProseLabel, DEFAULT_AIRPORT, findAirport } from "@/lib/airports";
import { withBasePath } from "@/lib/base-path";
import { BOARD_DAY_OPTIONS, allBoardFlights, boardDayDates, dayFlights, dayOptionLabel, readBoardDay } from "@/lib/board-day";
import { emptySelectionMessage } from "@/lib/board-copy";
import { STATUS_FILTERS, dayKeyLabel, matchesStatusFilter, statusFilterLabel } from "@/lib/flights";
import {
  FLASH_MS,
  detectChangedFlightIds,
  keepBoardOnFailure,
  livePhase,
  nextPollDelayMs,
  snapshotFlights,
} from "@/lib/live-update";
import type { BoardDayKey, BoardPayload, Direction, StatusFilter } from "@/lib/types";

const STATUS_VALUES = STATUS_FILTERS.map((item) => item.value);

type Distance = "near" | "wall" | "far";

function readInitialAirport(): string {
  if (typeof window === "undefined") return DEFAULT_AIRPORT;
  const fromUrl = new URLSearchParams(window.location.search).get("airport");
  if (findAirport(fromUrl)) return fromUrl!.toUpperCase();
  const stored = window.localStorage.getItem("board-airport");
  if (findAirport(stored)) return stored!.toUpperCase();
  return DEFAULT_AIRPORT;
}

function readEnum<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  const fromUrl = new URLSearchParams(window.location.search).get(key);
  if (fromUrl && allowed.includes(fromUrl as T)) return fromUrl as T;
  return fallback;
}

export function BoardApp() {
  const [airportCode, setAirportCode] = useState(DEFAULT_AIRPORT);
  const [day, setDay] = useState<BoardDayKey>("today");
  const [direction, setDirection] = useState<Direction>("departures");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [peer, setPeer] = useState("all");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [distance, setDistance] = useState<Distance>("near");
  const [ready, setReady] = useState(false);
  const [board, setBoard] = useState<BoardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [flashing, setFlashing] = useState<Set<string>>(new Set());
  const [liveEnabled, setLiveEnabled] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const previous = useRef(new Map<string, string>());
  const revision = useRef<string | null>(null);
  const boardRef = useRef<BoardPayload | null>(null);
  const errorCount = useRef(0);
  const pullRef = useRef<(mode: "first" | "poll" | "force" | "resume") => Promise<void>>(async () => {});
  const scheduleRef = useRef<() => void>(() => {});
  const liveEnabledRef = useRef(true);
  const flashTimer = useRef(0);

  useEffect(() => {
    setAirportCode(readInitialAirport());
    setDay(readBoardDay(new URLSearchParams(window.location.search).get("day")));
    setDirection(readEnum("flow", ["departures", "arrivals"] as const, "departures"));
    setStatus(readEnum("status", STATUS_VALUES, "all"));
    const storedPeer = new URLSearchParams(window.location.search).get("peer");
    if (storedPeer) setPeer(storedPeer.toUpperCase());
    const storedTheme = window.localStorage.getItem("board-theme");
    setTheme(storedTheme === "light" ? "light" : "dark");
    const storedDistance = window.localStorage.getItem("board-distance");
    if (storedDistance === "wall" || storedDistance === "far" || storedDistance === "near") {
      setDistance(storedDistance);
    }
    const live = window.localStorage.getItem("board-live") !== "0";
    liveEnabledRef.current = live;
    setLiveEnabled(live);
    setHidden(document.visibilityState === "hidden");
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("board-theme", theme);
  }, [ready, theme]);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.dataset.distance = distance;
    window.localStorage.setItem("board-distance", distance);
  }, [ready, distance]);

  useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href);
    url.searchParams.set("airport", airportCode);
    url.searchParams.set("day", day);
    url.searchParams.set("flow", direction);
    url.searchParams.set("status", status);
    if (peer === "all") url.searchParams.delete("peer");
    else url.searchParams.set("peer", peer);
    window.history.replaceState(null, "", url);
    window.localStorage.setItem("board-airport", airportCode);
  }, [ready, airportCode, day, direction, status, peer]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  useEffect(() => {
    if (!ready) return;
    liveEnabledRef.current = liveEnabled;
    window.localStorage.setItem("board-live", liveEnabled ? "1" : "0");
    scheduleRef.current();
  }, [ready, liveEnabled]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let timer = 0;
    previous.current = new Map();
    revision.current = null;
    errorCount.current = 0;

    function applyPayload(payload: BoardPayload) {
      const flights = [...payload.departures, ...payload.arrivals];
      const changed = detectChangedFlightIds(previous.current, flights);
      previous.current = snapshotFlights(flights);
      revision.current = payload.revision ?? revision.current;
      boardRef.current = payload;
      if (changed.size > 0) {
        setFlashing(changed);
        window.clearTimeout(flashTimer.current);
        flashTimer.current = window.setTimeout(() => setFlashing(new Set()), FLASH_MS);
      }
      setBoard(payload);
      setFailed(payload.stale && payload.error ? payload.error : null);
      errorCount.current = payload.stale && payload.error ? errorCount.current + 1 : 0;
    }

    async function pull(mode: "first" | "poll" | "force" | "resume") {
      if (mode !== "poll") setRefreshing(true);
      try {
        const params = new URLSearchParams({ airport: airportCode });
        if (mode === "force") params.set("refresh", "1");
        const headers: HeadersInit = {};
        if (mode === "poll" && revision.current) headers["If-None-Match"] = `"${revision.current}"`;
        const response = await fetch(withBasePath(`/api/board?${params.toString()}`), {
          cache: "no-store",
          headers,
        });
        if (response.status === 304) {
          if (!cancelled) {
            setFailed(null);
            errorCount.current = 0;
          }
          return;
        }
        if (!response.ok) throw new Error(`服务返回 ${response.status}`);
        const payload = (await response.json()) as BoardPayload;
        if (cancelled) return;
        applyPayload(payload);
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "请求失败";
        errorCount.current += 1;
        setFailed(message);
        if (!keepBoardOnFailure(boardRef.current)) {
          setBoard(null);
        }
      } finally {
        if (!cancelled) {
          setRefreshing(false);
          if (mode === "first") setLoading(false);
        }
      }
    }

    function schedule() {
      window.clearTimeout(timer);
      const delay = nextPollDelayMs({
        liveEnabled: liveEnabledRef.current,
        hidden: document.visibilityState === "hidden",
        refreshing: Boolean(boardRef.current?.refreshing),
        error: errorCount.current > 0,
        errorCount: errorCount.current,
      });
      if (delay == null) return;
      timer = window.setTimeout(async () => {
        await pull("poll");
        if (!cancelled) schedule();
      }, delay);
    }

    pullRef.current = pull;
    scheduleRef.current = schedule;
    setLoading(true);
    setRefreshing(true);
    void pull("first").then(() => {
      if (!cancelled) schedule();
    });

    function onVisible() {
      const nextHidden = document.visibilityState === "hidden";
      setHidden(nextHidden);
      if (!nextHidden && liveEnabledRef.current) {
        void pull("resume").then(() => {
          if (!cancelled) schedule();
        });
      } else {
        window.clearTimeout(timer);
      }
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearTimeout(flashTimer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, airportCode]);

  const airport = findAirport(airportCode) ?? AIRPORTS.find((item) => item.iata === DEFAULT_AIRPORT)!;
  const offsetSeconds = board?.offsetSeconds ?? 28800;
  const zone = board?.zoneLabel ?? "GMT+8";
  const clock = useMemo(() => formatClock(now, offsetSeconds), [now, offsetSeconds]);
  const dates = boardDayDates(board, now);
  const departures = dayFlights(board, day, "departures");
  const arrivals = dayFlights(board, day, "arrivals");
  const active = useMemo(
    () => dayFlights(board, day, direction),
    [board, day, direction],
  );

  const peerOptions = useMemo(() => {
    const codes = new Set<string>();
    for (const item of AIRPORTS) {
      if (item.iata !== airport.iata) codes.add(item.iata);
    }
    for (const flight of active) {
      if (flight.counterpart && flight.counterpart !== airport.iata) codes.add(flight.counterpart);
    }
    const items = [...codes]
      .map((code) => ({
        value: code,
        label: airportOptionLabel(code),
        keywords: airportOptionLabel(code),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh-Hans") || a.value.localeCompare(b.value));
    return [{ value: "all", label: "全部", keywords: "全部 all" }, ...items];
  }, [active, airport.iata]);

  useEffect(() => {
    if (!board || peer === "all") return;
    if (findAirport(peer) || active.some((flight) => flight.counterpart === peer)) return;
    setPeer("all");
  }, [board, peer, active]);

  const peerFiltered = useMemo(
    () => active.filter((flight) => peer === "all" || flight.counterpart === peer),
    [active, peer],
  );
  const counts = useMemo(() => {
    const byLabel: Record<string, number> = {};
    for (const item of STATUS_FILTERS) byLabel[item.label] = 0;
    for (const flight of peerFiltered) byLabel[flight.statusLabel] = (byLabel[flight.statusLabel] ?? 0) + 1;
    return { total: peerFiltered.length, byLabel };
  }, [peerFiltered]);
  const flights = useMemo(
    () => peerFiltered.filter((flight) => matchesStatusFilter(flight, status)),
    [peerFiltered, status],
  );
  const delayedCount = counts.byLabel["延误"] ?? 0;
  const cancelledCount = counts.byLabel["取消"] ?? 0;
  const flowLabel = direction === "departures" ? "出发" : "到达";
  const peerLabel = direction === "departures" ? "目的地" : "始发地";
  const hardFailure = Boolean(board && board.error && allBoardFlights(board).length === 0 && !board.stale);
  const showEmpty = Boolean(board && !hardFailure && flights.length === 0);
  const fact = showEmpty
    ? emptySelectionMessage({
        airport: airport.iata,
        direction,
        status,
        peer,
        day,
        date: dates[day],
      })
    : board && !hardFailure
      ? `列表随机场、日期、方向和状态筛选变化，并按间隔刷新。时刻为当地时间（${zone}）。`
      : "";

  function chooseAirport(code: string) {
    setAirportCode(code);
    setPeer("all");
  }

  function chooseDay(value: BoardDayKey) {
    setDay(value);
    setPeer("all");
    previous.current = new Map();
  }

  function chooseDirection(value: Direction) {
    setDirection(value);
    setPeer("all");
  }

  function toggleLive() {
    setLiveEnabled((current) => {
      const next = !current;
      liveEnabledRef.current = next;
      if (next && !hidden) {
        void pullRef.current("resume").then(() => scheduleRef.current());
      } else {
        scheduleRef.current();
      }
      return next;
    });
  }

  function refreshNow() {
    void pullRef.current("force").then(() => scheduleRef.current());
  }

  const phase = livePhase({
    hasBoard: Boolean(board),
    loading,
    refreshing: refreshing || Boolean(board?.refreshing),
    liveEnabled,
    hidden,
    error: failed,
  });
  const clientFailure = Boolean(failed && board && !(board.stale && board.error === failed));

  return (
    <div className="board">
      <header className="board-head module">
        <div>
          <h1 className="board-title">{airportProseLabel(airport.iata)}出发/到达看板</h1>
          <p className="meta" style={{ marginTop: 8 }}>
            {airport.province} · {dayKeyLabel(day)} {dates[day]} · 00:00–23:59 · 仅主航班
          </p>
        </div>
        <div>
          <p className="clock tabular" suppressHydrationWarning>{clock.time}</p>
          <p className="meta tabular" style={{ marginTop: 6 }} suppressHydrationWarning>
            {clock.date} · {zone}
          </p>
        </div>
        <div className="controls">
          <Segment
            label="日期"
            value={day}
            onChange={chooseDay}
            className="day-segment"
            options={BOARD_DAY_OPTIONS.map((item) => ({
              value: item.value,
              label: dayOptionLabel(item.value, dates[item.value]),
            }))}
          />
          <Segment
            label="主题"
            value={theme}
            onChange={setTheme}
            options={[
              { value: "dark", label: "深色" },
              { value: "light", label: "浅色" },
            ]}
          />
          <Segment
            label="观看距离"
            value={distance}
            onChange={setDistance}
            className="distance-toggle"
            options={[
              { value: "near", label: "近距离" },
              { value: "wall", label: "3–5 米" },
              { value: "far", label: "5–8 米" },
            ]}
          />
        </div>
      </header>

      <LiveControls
        phase={phase}
        liveEnabled={liveEnabled}
        fetchedAt={board?.fetchedAt ?? null}
        nextRefreshAt={board?.nextRefreshAt ?? null}
        now={now}
        refreshing={refreshing}
        canRetry={Boolean(failed)}
        onToggleLive={toggleLive}
        onRefresh={refreshNow}
      />

      <section className="module filter-module" aria-label="筛选">
        <h2 className="section-label">筛选</h2>
        <div className="filters">
          <div className="filter-field">
            <span className="meta">机场</span>
            <AirportSelect airport={airport} onChange={chooseAirport} />
          </div>
          <div className="filter-field">
            <span className="meta">进出</span>
            <Segment
              label="出发或到达"
              value={direction}
              onChange={chooseDirection}
              options={[
                { value: "departures", label: "出发", count: departures.length },
                { value: "arrivals", label: "到达", count: arrivals.length },
              ]}
            />
          </div>
          <div className="filter-field">
            <span className="meta">状态</span>
            <Segment
              label="状态"
              value={status}
              onChange={setStatus}
              className="status-segment"
              options={STATUS_FILTERS.map((item) => ({
                value: item.value,
                label: item.label,
                count: item.value === "all" ? counts.total : counts.byLabel[item.label] ?? 0,
              }))}
            />
          </div>
          <div className="filter-field">
            <span className="meta">{peerLabel}</span>
            <PeerSelect label={peerLabel} value={peerOptions.some((item) => item.value === peer) ? peer : "all"} options={peerOptions} onChange={setPeer} />
          </div>
        </div>
      </section>

      {fact ? <p className="fact" role="status">{fact}</p> : null}
      {board?.stale && board.error ? <p className="fact">{board.error}</p> : null}
      {clientFailure ? (
        <p className="fact live-error" role="alert">
          更新异常，仍显示当前班表。{failed}
        </p>
      ) : null}

      {flights.length > 0 ? (
        <div className="metrics">
          <Metric value={String(flights.length)} label="当前航班" detail={flowLabel} />
          <Metric value={String(direction === "departures" ? departures.length : arrivals.length)} label={direction === "departures" ? `${dayKeyLabel(day)}出发` : `${dayKeyLabel(day)}到达`} />
          <Metric value={String(delayedCount)} label="延误" tone={delayedCount > 0 ? "warning" : undefined} />
          <Metric value={String(cancelledCount)} label="取消" tone={cancelledCount > 0 ? "danger" : undefined} />
        </div>
      ) : null}

      <main className="module table-module" hidden={showEmpty}>
        <div className="section-row">
          <h2 className="section-label">航班动态</h2>
          <p className="meta tabular">{loading && !board ? "读取中" : flights.length > 0 ? `${flights.length} 班` : ""}</p>
        </div>
        {loading && !board ? <Skeleton /> : null}
        {!board && failed ? (
          <div className="error-panel" role="alert">
            暂时拿不到航班数据，不会编造班次。{failed}
          </div>
        ) : null}
        {hardFailure ? <div className="error-panel" role="alert">{board?.error}</div> : null}
        {flights.length > 0 ? (
          <>
            <FlightTable flights={flights} direction={direction} flashing={flashing} />
            <FlightCards flights={flights} direction={direction} flashing={flashing} />
          </>
        ) : null}
      </main>

      <section className="notes">
        <h2 className="section-label">数据说明</h2>
        <p className="note">
          时刻为机场当地时间（这些机场是 {zone}）。延误指预计或实际比计划晚 15 分钟及以上。状态按标签显示并筛选：准点 ●、登机 ▶、延误 ▲、取消 ×、调时 ◆、备降 ↪、未知 ·。调时不会因为晚点被算进延误。来源没有写明登机、调时或备降时，不会猜。
        </p>
        <p className="note">
          只保留主航班。Avionio 把代码共享标成子行的，整行丢掉，也不会把共享航班号叠到主航班上。看板按北京时间保留昨日、当日、明日三天，每天覆盖 00:00–23:59。来源没有给出的时段保持空白，不补班次。已起飞、已到达的航班仍列出，并显示来源给出的实际时刻。登机口和转盘只在来源明细写明时显示。
        </p>
        <p className="note tabular">
          {board ? `上次更新 ${formatStamp(board.fetchedAt, board.offsetSeconds)} ${board.zoneLabel}` : "正在获取航班"}
          {board?.partial ? " · 后续班次未取全" : ""}
          {status !== "all" ? ` · 当前状态 ${statusFilterLabel(status)}` : ""}
        </p>
      </section>
    </div>
  );
}

function Metric({
  value,
  label,
  detail,
  tone,
}: {
  value: string;
  label: string;
  detail?: string;
  tone?: "warning" | "danger";
}) {
  return (
    <div className="metric" data-tone={tone}>
      <b className="tabular">{value}</b>
      <span>{label}{detail ? ` · ${detail}` : ""}</span>
    </div>
  );
}

function Segment<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`segment ${className ?? ""}`}>
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          variant="ghost"
          role="radio"
          aria-checked={value === option.value}
          className="segment-btn h-auto min-h-11 rounded-[8px] border-0 bg-transparent px-3.5 shadow-none hover:bg-transparent active:translate-y-0"
          onClick={() => onChange(option.value)}
        >
          <span>{option.label}</span>
          {option.count !== undefined ? <span className="segment-count tabular">{option.count}</span> : null}
        </Button>
      ))}
    </div>
  );
}

function Skeleton() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="skeleton-row" />
      ))}
    </div>
  );
}

function formatClock(now: Date, offsetSeconds: number): { time: string; date: string } {
  const shifted = new Date(now.getTime() + offsetSeconds * 1000);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return {
    time: `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`,
    date: `${shifted.getUTCMonth() + 1}月${shifted.getUTCDate()}日  ${weekdays[shifted.getUTCDay()]}`,
  };
}

function formatStamp(iso: string, offsetSeconds: number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  const shifted = new Date(date.getTime() + offsetSeconds * 1000);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}
