"use client";

import type { Direction, Flight } from "@/lib/types";
import { RouteCode, StatusMark, TimeValue } from "@/components/board/status-mark";

export function standLabel(direction: Direction): string {
  return direction === "departures" ? "登机口" : "转盘";
}

export function standValue(flight: Flight, direction: Direction): string {
  const value = direction === "departures" ? flight.gate : flight.belt;
  return value || "—";
}

export function FlightTable({
  flights,
  direction,
  flashing,
}: {
  flights: Flight[];
  direction: Direction;
  flashing: Set<string>;
}) {
  const gate = standLabel(direction);
  return (
    <table className="flight-table">
      <colgroup>
        <col style={{ width: "17%" }} />
        <col style={{ width: "23%" }} />
        <col style={{ width: "17%" }} />
        <col style={{ width: "17%" }} />
        <col style={{ width: "12%" }} />
        <col style={{ width: "14%" }} />
      </colgroup>
      <thead>
        <tr>
          <th className="column-label">航班</th>
          <th className="column-label">航线</th>
          <th className="column-label">计划</th>
          <th className="column-label">预计</th>
          <th className="column-label">{gate}</th>
          <th className="column-label">状态</th>
        </tr>
      </thead>
      <tbody>
        {flights.map((flight) => (
          <tr key={flight.id} className={flashing.has(flight.id) ? "flash" : undefined}>
            <td>
              <div className={`flight-no tabular ${flight.cancelled ? "is-cancelled" : ""}`}>{flight.flight}</div>
              {flight.airline ? <div className="meta airline">{flight.airline}</div> : null}
            </td>
            <td>
              <RouteCode from={flight.origin} to={flight.destination} />
            </td>
            <td>
              <TimeValue clock={flight.scheduledLabel} zone={flight.zoneLabel} />
            </td>
            <td>
              <TimeValue clock={flight.estimatedLabel} zone={flight.zoneLabel} />
            </td>
            <td className="gate-cell tabular">{standValue(flight, direction)}</td>
            <td>
              <span className="status-cell" data-status={flight.status}>
                <StatusMark status={flight.status} />
                {flight.statusLabel}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function FlightCards({
  flights,
  direction,
}: {
  flights: Flight[];
  direction: Direction;
}) {
  return (
    <div className="flight-cards">
      {flights.map((flight) => (
        <article key={flight.id} className="flight-card">
          <div className={`flight-no tabular ${flight.cancelled ? "is-cancelled" : ""}`}>{flight.flight}</div>
          <span className="status-cell" data-status={flight.status}>
            <StatusMark status={flight.status} />
            {flight.statusLabel}
          </span>
          <RouteCode from={flight.origin} to={flight.destination} />
          <span className="gate-cell tabular">{standValue(flight, direction)}</span>
          <div className="card-times tabular">
            <TimeValue clock={flight.scheduledLabel} zone={flight.zoneLabel} />
            <span className="secondary"> · </span>
            <TimeValue clock={flight.estimatedLabel} zone={flight.zoneLabel} />
          </div>
        </article>
      ))}
    </div>
  );
}

export function AuxList({
  title,
  flights,
  direction,
}: {
  title: string;
  flights: Flight[];
  direction: Direction;
}) {
  return (
    <section className="aux-module" style={{ padding: "16px 18px" }}>
      <h2 className="column-label" style={{ fontSize: "var(--title)", letterSpacing: "0.04em" }}>{title}</h2>
      {flights.length === 0 ? <p className="note" style={{ marginTop: 12 }}>暂无剩余航班</p> : null}
      <ul style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 14 }}>
        {flights.slice(0, 6).map((flight) => (
          <li key={flight.id} style={{ display: "grid", gap: 2 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span className={`flight-no tabular ${flight.cancelled ? "is-cancelled" : ""}`}>{flight.flight}</span>
              <span className="status-cell" data-status={flight.status}>
                <StatusMark status={flight.status} />
                {flight.statusLabel}
              </span>
            </div>
            <RouteCode from={flight.origin} to={flight.destination} />
            <div className="meta tabular">
              {flight.scheduledLabel} {flight.zoneLabel}
              {direction === "departures" && flight.gate ? ` · 登机口 ${flight.gate}` : ""}
              {direction === "arrivals" && flight.belt ? ` · 转盘 ${flight.belt}` : ""}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
