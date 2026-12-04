"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AirportSelect } from "@/components/board/airport-select";
import { AuxList, FlightCards, FlightTable, standLabel } from "@/components/board/flight-views";
import { RouteCode, StatusMark } from "@/components/board/status-mark";
import { Button } from "@/components/ui/button";
import { AIRPORTS, DEFAULT_AIRPORT, findAirport } from "@/lib/airports";
import { withBasePath } from "@/lib/base-path";
import type { BoardPayload, Direction, Flight, StatusFilter } from "@/lib/types";

const POLL_MS = 30_000;

type Distance = "near" | "wall" | "far";

function applyFilters(flights: Flight[], status: StatusFilter, peer: string): Flight[] {
  return flights.filter((flight) => {
    if (peer !== "all" && flight.counterpart !== peer) return false;
    if (status === "delayed") return flight.delayed;
    if (status === "cancelled") return flight.cancelled;
    return true;
  });
}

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
  const previous = useRef(new Map<string, string>());

  useEffect(() => {
    setAirportCode(readInitialAirport());
    setDirection(readEnum("flow", ["departures", "arrivals"] as const, "departures"));
    setStatus(readEnum("status", ["all", "delayed", "cancelled"] as const, "all"));
    const storedPeer = new URLSearchParams(window.location.search).get("peer");
    if (storedPeer) setPeer(storedPeer);
    const storedTheme = window.localStorage.getItem("board-theme");
    setTheme(storedTheme === "light" ? "light" : "dark");
    const storedDistance = window.localStorage.getItem("board-distance");
    if (storedDistance === "wall" || storedDistance === "far" || storedDistance === "near") {
      setDistance(storedDistance);
    }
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
    url.searchParams.set("flow", direction);
    url.searchParams.set("status", status);
    if (peer === "all") url.searchParams.delete("peer");
    else url.searchParams.set("peer", peer);
    window.history.replaceState(null, "", url);
    window.localStorage.setItem("board-airport", airportCode);
  }, [ready, airportCode, direction, status, peer]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let timer = 0;

    async function pull(isFirst: boolean) {
      try {
        const response = await fetch(withBasePath(`/api/board?airport=${encodeURIComponent(airportCode)}`), { cache: "no-store" });
        if (!response.ok) throw new Error(`服务返回 ${response.status}`);
        const payload = (await response.json()) as BoardPayload;
        if (cancelled) return;
        const nextStatuses = new Map<string, string>();
        const changed = new Set<string>();
        for (const flight of [...payload.departures, ...payload.arrivals]) {
          nextStatuses.set(flight.id, flight.status);
          const before = previous.current.get(flight.id);
          if (before && before !== flight.status) changed.add(flight.id);
        }
        previous.current = nextStatuses;
        if (changed.size > 0) {
          setFlashing(changed);
          window.setTimeout(() => setFlashing(new Set()), 400);
        }
        setBoard(payload);
        setFailed(null);
      } catch (error) {
        if (cancelled) return;
        setFailed(error instanceof Error ? error.message : "请求失败");
      } finally {
        if (!cancelled && isFirst) setLoading(false);
      }
    }

    setLoading(true);
    void pull(true);
    function schedule() {
      const hidden = document.visibilityState === "hidden";
      timer = window.setTimeout(async () => {
        await pull(false);
        if (!cancelled) schedule();
      }, hidden ? 90_000 : POLL_MS);
    }
    schedule();
    function onVisible() {
      if (document.visibilityState === "visible") void pull(false);
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, airportCode]);

  const airport = findAirport(airportCode) ?? AIRPORTS.find((item) => item.iata === DEFAULT_AIRPORT)!;
  const offsetSeconds = board?.offsetSeconds ?? 28800;
  const zone = board?.zoneLabel ?? "GMT+8";
  const clock = useMemo(() => formatClock(now, offsetSeconds), [now, offsetSeconds]);
  const active = useMemo(
    () => (direction === "departures" ? board?.departures ?? [] : board?.arrivals ?? []),
    [board, direction],
  );
  const other = direction === "departures" ? board?.arrivals ?? [] : board?.departures ?? [];
  const otherDirection: Direction = direction === "departures" ? "arrivals" : "departures";

  const peers = useMemo(() => {
    const map = new Map<string, string>();
    for (const flight of active) {
      if (!map.has(flight.counterpart)) map.set(flight.counterpart, flight.counterpartName);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "zh-CN") || a[0].localeCompare(b[0]));
  }, [active]);

  useEffect(() => {
    if (!board) return;
    if (peer !== "all" && !peers.some(([code]) => code === peer)) setPeer("all");
  }, [board, peer, peers]);

  const flights = applyFilters(active, status, peer);
  const auxFlights = applyFilters(other, status, peer);
  const exceptions = flights.filter((flight) => flight.cancelled || flight.delayed || flight.status === "retimed");
  const title = direction === "departures" ? "出港" : "进港";
  const auxTitle = direction === "departures" ? "进港" : "出港";

  return (
    <div className="board">
      <div className="slave">
        <header className="time-module">
          <div>
            <p className="clock tabular" suppressHydrationWarning>{clock.time}</p>
            <p className="meta tabular" style={{ marginTop: 6 }} suppressHydrationWarning>
              {clock.date} · {zone}
            </p>
          </div>
          <div style={{ display: "grid", gap: 8, justifyItems: "start" }}>
            <h1 className="sr-only">机场看板</h1>
            <AirportSelect airport={airport} onChange={setAirportCode} />
            <p className="meta">{airport.province} · 剩余航班 · 仅主航班</p>
          </div>
          <div className="controls">
            <Segment
              label="进出港"
              value={direction}
              onChange={setDirection}
              options={[
                { value: "departures", label: "出港" },
                { value: "arrivals", label: "进港" },
              ]}
            />
            <Segment
              label="状态"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "全部" },
                { value: "delayed", label: "延误" },
                { value: "cancelled", label: "取消" },
              ]}
            />
            <label className="select-trigger">
              <span className="meta">{direction === "departures" ? "到达" : "出发"}</span>
              <select
                aria-label={direction === "departures" ? "按到达机场筛选" : "按出发机场筛选"}
                value={peers.some(([code]) => code === peer) ? peer : "all"}
                onChange={(event) => setPeer(event.target.value)}
                style={{ background: "transparent", border: 0, color: "inherit", minHeight: 44 }}
              >
                <option value="all">全部</option>
                {peers.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name} {code}
                  </option>
                ))}
              </select>
            </label>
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

        {exceptions.length > 0 ? (
          <div className="exception" role="status">
            {exceptions.slice(0, 4).map((flight) => (
              <span key={flight.id} className="exception-item" data-status={flight.status}>
                <StatusMark status={flight.status} />
                <span>{flight.statusLabel}</span>
                <span className="tabular">{flight.flight}</span>
                <RouteCode from={flight.origin} to={flight.destination} />
              </span>
            ))}
            {exceptions.length > 4 ? <span className="meta">另有 {exceptions.length - 4} 班</span> : null}
          </div>
        ) : null}

        <div className="aux-slave">
          <AuxList title={auxTitle} flights={auxFlights} direction={otherDirection} />
        </div>
        <p className="updated tabular">
          {board ? `上次更新 ${formatStamp(board.fetchedAt, board.offsetSeconds)} ${board.zoneLabel}` : "正在获取航班"}
          {board?.partial ? " · 后续班次未取全" : ""}
          {board?.stale && board.error ? ` · ${board.error}` : ""}
        </p>
      </div>

      <div className="hinge" aria-hidden="true" />

      <main className="master table-module" style={{ padding: "18px 8px 8px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "0 12px 12px" }}>
          <h2 style={{ fontSize: "var(--title)", fontWeight: 500 }}>{title}</h2>
          <p className="meta tabular">{loading && !board ? "读取中" : `${flights.length} 班`}</p>
        </div>
        {loading && !board ? <Skeleton /> : null}
        {!board && failed ? (
          <div className="error-panel" role="alert">
            暂时拿不到航班数据，不会编造班次。{failed}
          </div>
        ) : null}
        {board && !board.stale && board.error && board.departures.length + board.arrivals.length === 0 ? (
          <div className="error-panel" role="alert">{board.error}</div>
        ) : null}
        {board && flights.length === 0 && !board.error ? (
          <p className="empty">这个筛选下没有剩余航班。</p>
        ) : null}
        {flights.length > 0 ? (
          <>
            <FlightTable flights={flights} direction={direction} flashing={flashing} />
            <FlightCards flights={flights} direction={direction} />
          </>
        ) : null}
        <p className="note" style={{ padding: "14px 12px 10px" }}>
          {standLabel(direction)}只在来源写明时显示。代码共享航班不列出。延误指预计或实际比计划晚 15 分钟及以上。
        </p>
      </main>

      <div className="aux-rail">
        <AuxList title={auxTitle} flights={auxFlights} direction={otherDirection} />
      </div>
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
  options: { value: T; label: string }[];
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
          {option.label}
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
