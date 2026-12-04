"use client";

import type { Direction, Flight } from "@/lib/types";
import { RouteText, StatusMark, TimeValue } from "@/components/board/status-mark";

export function standLabel(direction: Direction): string {
  return direction === "departures" ? "登机口" : "转盘";
}

export function standValue(flight: Flight, direction: Direction): string {
  const value = direction === "departures" ? flight.gate : flight.belt;
  return value || "—";
}

function dash(value: string | null): string {
  return value && value.trim() ? value : "—";
}

function Estimate({ flight }: { flight: Flight }) {
  if (flight.actualLabel) {
    return (
      <span>
        实际 <TimeValue clock={flight.actualLabel} zone={flight.zoneLabel} />
      </span>
    );
  }
  if (flight.estimatedLabel) {
    return (
      <span>
        预计 <TimeValue clock={flight.estimatedLabel} zone={flight.zoneLabel} />
      </span>
    );
  }
  return <span className="secondary">—</span>;
}

export function FlightTable({
  flights,
  direction,
  airport,
  flashing,
}: {
  flights: Flight[];
  direction: Direction;
  airport: string;
  flashing: Set<string>;
}) {
  const gate = standLabel(direction);
  return (
    <div className="table-scroll">
      <table className="flight-table">
        <colgroup>
          <col style={{ width: "11%" }} />
          <col style={{ width: "16%" }} />
          <col style={{ width: "22%" }} />
          <col style={{ width: "8%" }} />
          <col style={{ width: "9%" }} />
          <col style={{ width: "12%" }} />
          <col style={{ width: "13%" }} />
          <col style={{ width: "9%" }} />
        </colgroup>
        <thead>
          <tr>
            <th className="column-label">航班</th>
            <th className="column-label">航司</th>
            <th className="column-label">航线</th>
            <th className="column-label">航站</th>
            <th className="column-label">{gate}</th>
            <th className="column-label">计划</th>
            <th className="column-label">预计/实际</th>
            <th className="column-label">状态</th>
          </tr>
        </thead>
        <tbody>
          {flights.map((flight) => (
            <tr key={flight.id} className={flashing.has(flight.id) ? "flash" : undefined}>
              <td>
                <div className={`flight-no tabular ${flight.cancelled ? "is-cancelled" : ""}`}>{flight.flight}</div>
              </td>
              <td>{dash(flight.airline)}</td>
              <td>
                <RouteText
                  airport={airport}
                  counterpart={flight.counterpart}
                  counterpartName={flight.counterpartName}
                  direction={direction}
                />
              </td>
              <td className="tabular">{dash(flight.terminal)}</td>
              <td className="gate-cell tabular">{standValue(flight, direction)}</td>
              <td>
                <TimeValue clock={flight.scheduledLabel} zone={flight.zoneLabel} />
              </td>
              <td>
                <Estimate flight={flight} />
              </td>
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
    </div>
  );
}

export function FlightCards({
  flights,
  direction,
  airport,
}: {
  flights: Flight[];
  direction: Direction;
  airport: string;
}) {
  const gate = standLabel(direction);
  return (
    <div className="flight-cards">
      {flights.map((flight) => (
        <article key={flight.id} className="flight-card">
          <div className={`flight-no tabular ${flight.cancelled ? "is-cancelled" : ""}`}>{flight.flight}</div>
          <span className="status-cell" data-status={flight.status}>
            <StatusMark status={flight.status} />
            {flight.statusLabel}
          </span>
          <div className="secondary" style={{ gridColumn: "1 / -1" }}>{dash(flight.airline)}</div>
          <RouteText
            airport={airport}
            counterpart={flight.counterpart}
            counterpartName={flight.counterpartName}
            direction={direction}
          />
          <span className="gate-cell tabular">
            {gate} {standValue(flight, direction)}
          </span>
          <div className="card-times tabular">
            <TimeValue clock={flight.scheduledLabel} zone={flight.zoneLabel} />
            <span className="secondary"> · </span>
            <Estimate flight={flight} />
            {flight.terminal ? <span className="secondary"> · 航站 {flight.terminal}</span> : null}
          </div>
        </article>
      ))}
    </div>
  );
}
