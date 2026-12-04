import assert from "node:assert/strict";
import test from "node:test";
import { emptySelectionMessage } from "./board-copy";
import { matchesStatusFilter, rowsToFlights } from "./flights";
import type { TimetableRow } from "./avionio";

function row(partial: Partial<TimetableRow> & Pick<TimetableRow, "flight" | "kind" | "scheduledClock">): TimetableRow {
  return {
    airline: "Test Air",
    counterpart: "PEK",
    counterpartCity: "Beijing",
    dateText: "04 Dec",
    rawStatus: partial.kind,
    statusClock: null,
    detailPath: null,
    ...partial,
  };
}

test("retimed flights are labeled 调时 and stay out of the delay filter", () => {
  const flights = rowsToFlights({
    rows: [
      row({
        flight: "CZ9001",
        kind: "retimed",
        scheduledClock: "18:00",
        statusClock: "18:40",
        rawStatus: "Rescheduled 18:40",
      }),
      row({
        flight: "CA1001",
        kind: "estimated",
        scheduledClock: "19:00",
        statusClock: "19:20",
        rawStatus: "Estimated 19:20",
      }),
    ],
    direction: "departures",
    airport: "CGO",
    boardDate: "2026-12-04",
    offsetSeconds: 28800,
    nameFor: (iata) => iata,
  });
  const retimed = flights.find((flight) => flight.flight === "CZ9001");
  const late = flights.find((flight) => flight.flight === "CA1001");
  assert.equal(retimed?.statusLabel, "调时");
  assert.equal(retimed?.mark, "◆");
  assert.equal(retimed?.delayed, true);
  assert.equal(matchesStatusFilter(retimed!, "delayed"), false);
  assert.equal(matchesStatusFilter(retimed!, "retimed"), true);
  assert.equal(late?.statusLabel, "延误");
  assert.equal(matchesStatusFilter(late!, "delayed"), true);
  assert.equal(matchesStatusFilter(late!, "ontime"), false);
});

test("an empty status selection is one factual line", () => {
  assert.equal(
    emptySelectionMessage({
      airport: "CGO",
      direction: "departures",
      status: "retimed",
      peer: "all",
    }),
    "郑州新郑（CGO）当前没有状态为「调时」的剩余出发航班。",
  );
  assert.equal(
    emptySelectionMessage({
      airport: "CGO",
      direction: "arrivals",
      status: "all",
      peer: "SHA",
    }),
    "郑州新郑（CGO）当前没有剩余来自上海虹桥（SHA）的航班。",
  );
  assert.match(
    emptySelectionMessage({
      airport: "CGO",
      direction: "departures",
      status: "boarding",
      peer: "CAN",
    }),
    /郑州新郑（CGO）前往广州白云（CAN）的剩余航班里，没有状态为「登机」的记录。/,
  );
  assert.equal(
    emptySelectionMessage({
      airport: "CGO",
      direction: "departures",
      status: "all",
      peer: "MXP",
    }),
    "郑州新郑（CGO）当前没有剩余前往米兰马尔彭萨（MXP）的航班。",
  );
  assert.equal(
    emptySelectionMessage({
      airport: "CGO",
      direction: "departures",
      status: "all",
      peer: "ZZZ",
    }),
    "郑州新郑（CGO）当前没有剩余前往ZZZ的航班。",
  );
});
