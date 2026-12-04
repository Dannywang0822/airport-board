"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AirportSelect, PeerSelect } from "@/components/board/airport-select";
import { FlightCards, FlightTable } from "@/components/board/flight-views";
import { Button } from "@/components/ui/button";
import { AIRPORTS, DEFAULT_AIRPORT, findAirport, shortAirportName } from "@/lib/airports";
import { withBasePath } from "@/lib/base-path";
import { emptySelectionMessage } from "@/lib/board-copy";
import { STATUS_FILTERS, matchesStatusFilter, statusFilterLabel } from "@/lib/flights";
import type { BoardPayload, Direction, StatusFilter } from "@/lib/types";

const POLL_MS = 30_000;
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
    setStatus(readEnum("status", STATUS_VALUES, "all"));
    const storedPeer = new URLSearchParams(window.location.search).get("peer");
    if (storedPeer) setPeer(storedPeer.toUpperCase());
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
          nextStatuses.set(flight.id, `${flight.statusLabel}|${flight.estimatedLabel ?? ""}|${flight.gate ?? ""}|${flight.belt ?? ""}`);
          const before = previous.current.get(flight.id);
          if (before && before !== nextStatuses.get(flight.id)) changed.add(flight.id);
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
  const airportName = shortAirportName(airport);
  const offsetSeconds = board?.offsetSeconds ?? 28800;
  const zone = board?.zoneLabel ?? "GMT+8";
  const clock = useMemo(() => formatClock(now, offsetSeconds), [now, offsetSeconds]);
  const departures = board?.departures ?? [];
  const arrivals = board?.arrivals ?? [];
  const active = useMemo(
    () => (direction === "departures" ? board?.departures ?? [] : board?.arrivals ?? []),
    [board, direction],
  );

  const peerOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of AIRPORTS) {
      if (item.iata === airport.iata) continue;
      seen.set(item.iata, shortAirportName(item));
    }
    for (const flight of active) {
      if (flight.counterpart === airport.iata) continue;
      if (!seen.has(flight.counterpart)) seen.set(flight.counterpart, flight.counterpartName);
    }
    const items = [...seen.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], "zh-Hans") || a[0].localeCompare(b[0]))
      .map(([code, name]) => ({
        value: code,
        label: `${name} ${code}`,
        keywords: `${name} ${code}`,
      }));
    return [{ value: "all", label: "全部", keywords: "全部 all" }, ...items];
  }, [active, airport.iata]);

  useEffect(() => {
    if (!board || peer === "all") return;
    if (findAirport(peer) || active.some((flight) => flight.counterpart === peer)) return;
    setPeer("all");
  }, [board, peer, active]);

  const peerName = peer === "all" ? "" : peerOptions.find((item) => item.value === peer)?.label.replace(` ${peer}`, "") ?? peer;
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
  const hardFailure = Boolean(board && board.error && departures.length + arrivals.length === 0 && !board.stale);
  const showEmpty = Boolean(board && !hardFailure && flights.length === 0);
  const fact = showEmpty
    ? emptySelectionMessage({
        airportName,
        airport: airport.iata,
        direction,
        status,
        peer,
        peerName,
      })
    : board && !hardFailure
      ? `列表随机场、方向和状态筛选变化，并按间隔刷新。时刻为当地时间（${zone}）。`
      : "";

  function chooseAirport(code: string) {
    setAirportCode(code);
    setPeer("all");
  }

  function chooseDirection(value: Direction) {
    setDirection(value);
    setPeer("all");
  }

  return (
    <div className="board">
      <header className="board-head module">
        <div>
          <h1 className="board-title">{airportName}（{airport.iata}）出发/到达看板</h1>
          <p className="meta" style={{ marginTop: 8 }}>
            {airport.province} · 剩余航班 · 仅主航班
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

      {flights.length > 0 ? (
        <div className="metrics">
          <Metric value={String(flights.length)} label="当前航班" detail={flowLabel} />
          <Metric value={String(direction === "departures" ? departures.length : arrivals.length)} label={direction === "departures" ? "剩余出发" : "剩余到达"} />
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
            <FlightTable flights={flights} direction={direction} airport={airport.iata} flashing={flashing} />
            <FlightCards flights={flights} direction={direction} airport={airport.iata} />
          </>
        ) : null}
      </main>

      <section className="notes">
        <h2 className="section-label">数据说明</h2>
        <p className="note">
          时刻为机场当地时间（这些机场是 {zone}）。延误指预计或实际比计划晚 15 分钟及以上。状态按标签显示并筛选：准点 ●、登机 ▶、延误 ▲、取消 ×、调时 ◆、备降 ↪、未知 ·。调时不会因为晚点被算进延误。来源没有写明登机、调时或备降时，不会猜。
        </p>
        <p className="note">
          只保留主航班。Avionio 把代码共享标成子行的，整行丢掉，也不会把共享航班号叠到主航班上。已经起飞的出发、已经到达的到达不放在剩余列表里。登机口和转盘只在来源明细写明时显示。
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
