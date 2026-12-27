import assert from "node:assert/strict";
import test from "node:test";
import {
  FLASH_MS,
  LIVE_POLL_MS,
  detectChangedFlightIds,
  flightChangeKey,
  formatBeijingStamp,
  keepBoardOnFailure,
  livePhase,
  livePhaseLabel,
  nextPollDelayMs,
  secondsSince,
  secondsUntil,
  snapshotFlights,
} from "./live-update";
import type { BoardPayload, Flight } from "./types";

function flight(partial: Partial<Flight> & Pick<Flight, "id">): Flight {
  return {
    flight: "CZ5746",
    airline: "China Southern Airlines",
    origin: "CGO",
    destination: "CAN",
    counterpart: "CAN",
    counterpartName: "广州白云",
    scheduledAt: "2026-12-04T16:00:00+08:00",
    localDate: "2026-12-04",
    scheduledLabel: "16:00",
    estimatedLabel: "16:16",
    actualLabel: null,
    zoneLabel: "GMT+8",
    gate: "206",
    belt: null,
    terminal: "2",
    detailPath: null,
    status: "delayed",
    statusLabel: "延误",
    mark: "▲",
    delayed: true,
    cancelled: false,
    ...partial,
  };
}

function board(partial: Partial<BoardPayload> = {}): BoardPayload {
  return {
    airport: { iata: "CGO", name: "郑州新郑", province: "河南" },
    zoneLabel: "GMT+8",
    offsetSeconds: 28800,
    fetchedAt: "2026-12-27T05:00:00.000Z",
    stale: false,
    partial: false,
    error: null,
    source: "test",
    dates: { yesterday: "2026-12-03", today: "2026-12-04", tomorrow: "2026-12-05" },
    days: {
      yesterday: { date: "2026-12-03", departures: [], arrivals: [] },
      today: { date: "2026-12-04", departures: [flight({ id: "CZ5746|1" })], arrivals: [] },
      tomorrow: { date: "2026-12-05", departures: [], arrivals: [] },
    },
    departures: [flight({ id: "CZ5746|1" })],
    arrivals: [],
    ...partial,
  };
}

test("change detection watches status, gate, and estimated or actual time", () => {
  const first = flight({ id: "CZ5746|1" });
  assert.equal(
    flightChangeKey(first),
    "延误|16:16||206||16:00",
  );
  const previous = snapshotFlights([first]);
  assert.equal(detectChangedFlightIds(new Map(), [first]).size, 0);
  assert.equal(detectChangedFlightIds(previous, [first]).size, 0);
  assert.deepEqual(
    [...detectChangedFlightIds(previous, [flight({ id: "CZ5746|1", statusLabel: "登机", gate: "208" })])],
    ["CZ5746|1"],
  );
  assert.deepEqual(
    [...detectChangedFlightIds(previous, [flight({ id: "CZ5746|1", estimatedLabel: "16:30" })])],
    ["CZ5746|1"],
  );
  assert.deepEqual(
    [...detectChangedFlightIds(previous, [flight({ id: "CZ5746|1", actualLabel: "16:20" })])],
    ["CZ5746|1"],
  );
});

test("live status labels stay short and polling pauses in the background", () => {
  assert.equal(livePhaseLabel("live"), "实时更新中");
  assert.equal(livePhaseLabel("refreshing"), "正在刷新");
  assert.equal(livePhaseLabel("paused"), "已暂停");
  assert.equal(livePhaseLabel("hidden"), "已暂停");
  assert.equal(livePhaseLabel("error"), "更新异常");
  assert.equal(
    livePhase({
      hasBoard: true,
      loading: false,
      refreshing: false,
      liveEnabled: true,
      hidden: false,
      error: null,
    }),
    "live",
  );
  assert.equal(
    livePhase({
      hasBoard: true,
      loading: false,
      refreshing: true,
      liveEnabled: true,
      hidden: false,
      error: null,
    }),
    "refreshing",
  );
  assert.equal(nextPollDelayMs({ liveEnabled: true, hidden: false, refreshing: false, error: false, errorCount: 0 }), LIVE_POLL_MS);
  assert.equal(nextPollDelayMs({ liveEnabled: false, hidden: false, refreshing: false, error: false, errorCount: 0 }), null);
  assert.equal(nextPollDelayMs({ liveEnabled: true, hidden: true, refreshing: false, error: false, errorCount: 0 }), null);
  assert.equal(nextPollDelayMs({ liveEnabled: true, hidden: false, refreshing: true, error: false, errorCount: 0 }), 3000);
  assert.equal(nextPollDelayMs({ liveEnabled: true, hidden: false, refreshing: false, error: true, errorCount: 3 }), 30000);
  assert.equal(FLASH_MS >= 180 && FLASH_MS <= 240, true);
});

test("Beijing timestamps and failure retention stay stable", () => {
  assert.equal(formatBeijingStamp("2026-12-27T05:32:08.000Z"), "13:32:08");
  assert.equal(secondsSince("2026-12-27T05:32:08.000Z", new Date("2026-12-27T05:32:20.000Z")), 12);
  assert.equal(secondsUntil("2026-12-27T05:32:20.000Z", new Date("2026-12-27T05:32:08.000Z")), 12);
  assert.equal(keepBoardOnFailure(board()), true);
  assert.equal(keepBoardOnFailure(board({ departures: [], arrivals: [], stale: true, error: "暂时连不上" })), true);
  assert.equal(keepBoardOnFailure(null), false);
});
