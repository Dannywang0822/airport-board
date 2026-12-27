import assert from "node:assert/strict";
import test from "node:test";
import { dayFlights, dayOptionLabel, readBoardDay } from "./board-day";
import type { BoardPayload, Flight } from "./types";

function flight(id: string, localDate: string): Flight {
  return {
    id,
    flight: id,
    airline: "Test",
    origin: "CGO",
    destination: "CAN",
    counterpart: "CAN",
    counterpartName: "广州白云",
    scheduledAt: `${localDate}T08:00:00+08:00`,
    localDate,
    scheduledLabel: "08:00",
    estimatedLabel: null,
    actualLabel: null,
    zoneLabel: "GMT+8",
    gate: null,
    belt: null,
    terminal: null,
    detailPath: null,
    status: "ontime",
    statusLabel: "准点",
    mark: "●",
    delayed: false,
    cancelled: false,
  };
}

function board(): BoardPayload {
  return {
    airport: { iata: "CGO", name: "郑州新郑", province: "河南" },
    zoneLabel: "GMT+8",
    offsetSeconds: 28800,
    fetchedAt: "2026-12-27T07:00:00.000Z",
    stale: false,
    partial: false,
    error: null,
    source: "test",
    dates: { yesterday: "2026-12-26", today: "2026-12-27", tomorrow: "2026-12-28" },
    days: {
      yesterday: { date: "2026-12-26", departures: [flight("Y1", "2026-12-26")], arrivals: [] },
      today: { date: "2026-12-27", departures: [flight("T1", "2026-12-27")], arrivals: [flight("T2", "2026-12-27")] },
      tomorrow: { date: "2026-12-28", departures: [], arrivals: [flight("M1", "2026-12-28")] },
    },
    departures: [flight("T1", "2026-12-27")],
    arrivals: [flight("T2", "2026-12-27")],
  };
}

test("date switch defaults to today and reads the matching natural day", () => {
  assert.equal(readBoardDay(null), "today");
  assert.equal(readBoardDay("yesterday"), "yesterday");
  assert.equal(readBoardDay("next-week"), "today");
  assert.equal(dayOptionLabel("today", "2026-12-27"), "当日 12-27");
  const payload = board();
  assert.deepEqual(dayFlights(payload, "yesterday", "departures").map((item) => item.flight), ["Y1"]);
  assert.deepEqual(dayFlights(payload, "today", "arrivals").map((item) => item.flight), ["T2"]);
  assert.deepEqual(dayFlights(payload, "tomorrow", "arrivals").map((item) => item.flight), ["M1"]);
  assert.equal(dayFlights(payload, "tomorrow", "departures").length, 0);
});
