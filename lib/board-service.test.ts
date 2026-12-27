import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  configureBoardForTests,
  getBoard,
  resetBoardStateForTests,
} from "./board-service";
import { avionioWallTs } from "./time";

const NOW = Date.parse("2026-12-27T07:00:00.000Z");
let clock = NOW;

function dateFromTs(ts: string | null): string {
  if (!ts) return "2026-12-27";
  return new Date(Number(ts)).toISOString().slice(0, 10);
}

function dayLabel(date: string): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${date.slice(8, 10)} ${months[Number(date.slice(5, 7)) - 1]}`;
}

function row(input: { time: string; date: string; flight: string; status: string; iata?: string }): string {
  return `
  <tr class="tt-row ">
    <td class="tt-t">${input.time}</td>
    <td class="tt-d">${dayLabel(input.date)}</td>
    <td class="tt-i">${input.iata ?? "CAN"}</td>
    <td class="tt-ap">Guangzhou</td>
    <td class="tt-f"><a href="/en/flight/${input.flight.toLowerCase()}">${input.flight}</a></td>
    <td class="tt-al">China Southern Airlines</td>
    <td class="tt-s">${input.status}</td>
  </tr>`;
}

function pageHtml(date: string, rows: string, nextPage: number | null): string {
  const next = nextPage == null
    ? ""
    : `<a class="next-flights" href="/en/airport/cgo/departures" data-ts="${avionioWallTs(date)}" data-page="${nextPage}"></a>`;
  return `
<div id="tt-local-time" data-offset="28800">Local time: <span>15:00:00</span></div>
<div id="tt-date" data-value="${date}"></div>
<table><tbody>${rows}</tbody></table>
${next}
`;
}

type MockState = {
  hits: number;
  fail: boolean;
  delayMs: number;
  urls: string[];
  shortTomorrow: boolean;
};

async function withMockUpstream(run: (state: MockState) => Promise<void>): Promise<void> {
  const state: MockState = { hits: 0, fail: false, delayMs: 0, urls: [], shortTomorrow: false };
  const server = http.createServer((request, response) => {
    state.hits += 1;
    state.urls.push(request.url ?? "/");
    const finish = () => {
      if (state.fail) {
        response.statusCode = 503;
        response.end("unavailable");
        return;
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const ts = url.searchParams.get("ts");
      const date = dateFromTs(ts);
      const clock = ts ? new Date(Number(ts)).toISOString().slice(11, 16) : "00:00";
      const page = url.searchParams.get("page");
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      if (state.shortTomorrow && date === "2026-12-28") {
        if (clock >= "12:00") {
          response.end(pageHtml(date, row({ time: "18:40", date, flight: "CZ5888", status: "Scheduled" }), null));
          return;
        }
        response.end(pageHtml(date, row({ time: "05:00", date, flight: "CF257", status: "Scheduled" }), null));
        return;
      }
      if (page === "1") {
        response.end(pageHtml(date, [
          row({ time: "16:00", date, flight: "CZ5746", status: "Estimated 16:16" }),
          row({ time: "18:20", date, flight: "MU5101", status: "Scheduled" }),
          row({ time: "23:59", date, flight: "CZ5999", status: "Scheduled" }),
        ].join(""), 2));
        return;
      }
      if (page === "2") {
        const nextDate = date === "2026-12-28" ? "2026-12-29" : date === "2026-12-27" ? "2026-12-28" : "2026-12-27";
        response.end(pageHtml(nextDate, [
          row({ time: "00:05", date: nextDate, flight: "CZ6000", status: "Scheduled" }),
        ].join(""), null));
        return;
      }
      const previous = date === "2026-12-26" ? "2026-12-25" : date === "2026-12-27" ? "2026-12-26" : "2026-12-27";
      response.end(pageHtml(date, [
        row({ time: "00:00", date, flight: "CZ5000", status: "Departed 00:04" }),
        row({ time: "16:00", date, flight: "CZ5746", status: "Estimated 16:16" }),
        row({ time: "23:50", date: previous, flight: "OLD1", status: "Departed 23:55" }),
      ].join(""), 1));
    };
    if (state.delayMs > 0) setTimeout(finish, state.delayMs);
    else finish();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("mock upstream failed to bind");
  const previous = {
    UPSTREAM_BASE: process.env.UPSTREAM_BASE,
    BOARD_PAGE_LIMIT: process.env.BOARD_PAGE_LIMIT,
    BOARD_DETAIL_LIMIT: process.env.BOARD_DETAIL_LIMIT,
    BOARD_UPSTREAM_DELAY_MS: process.env.BOARD_UPSTREAM_DELAY_MS,
  };
  process.env.UPSTREAM_BASE = `http://127.0.0.1:${address.port}`;
  process.env.BOARD_PAGE_LIMIT = "4";
  process.env.BOARD_DETAIL_LIMIT = "0";
  process.env.BOARD_UPSTREAM_DELAY_MS = "0";
  resetBoardStateForTests();
  clock = NOW;
  configureBoardForTests({
    refreshMs: 80,
    forceCooldownMs: 40,
    yesterdayRefreshMs: 400,
    tomorrowRefreshMs: 400,
    background: false,
    now: () => clock,
  });

  try {
    await run(state);
  } finally {
    resetBoardStateForTests();
    server.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("fresh cache is shared and does not hit upstream again", async () => {
  await withMockUpstream(async (state) => {
    const first = await getBoard("CGO");
    const hitsAfterFirst = state.hits;
    assert.equal(first.airport.iata, "CGO");
    assert.equal(first.dates.today, "2026-12-27");
    assert.equal(first.departures.some((flight) => flight.flight === "CZ5746"), true);
    assert.ok(first.revision);
    assert.equal(hitsAfterFirst > 0, true);

    const second = await getBoard("cgo");
    assert.equal(state.hits, hitsAfterFirst);
    assert.equal(second.revision, first.revision);
    assert.equal(second.fetchedAt, first.fetchedAt);
  });
});

test("concurrent requests for the same airport share one upstream refresh", async () => {
  await withMockUpstream(async (state) => {
    state.delayMs = 40;
    const [left, right] = await Promise.all([getBoard("CGO"), getBoard("CGO")]);
    assert.equal(left.revision, right.revision);
    const hits = state.hits;
    assert.equal(hits > 0, true);
    await getBoard("CGO");
    assert.equal(state.hits, hits);
  });
});

test("force refresh respects cooldown and then fetches again", async () => {
  await withMockUpstream(async (state) => {
    const first = await getBoard("CGO");
    const hitsAfterFirst = state.hits;
    const limited = await getBoard("CGO", { force: true });
    assert.equal(limited.refreshLimited, true);
    assert.equal(state.hits, hitsAfterFirst);
    assert.equal(limited.fetchedAt, first.fetchedAt);

    clock += 50;
    const forced = await getBoard("CGO", { force: true });
    assert.equal(forced.refreshLimited, false);
    assert.equal(state.hits > hitsAfterFirst, true);
  });
});

test("expired cache returns the last board immediately and refreshes in the background", async () => {
  await withMockUpstream(async (state) => {
    const first = await getBoard("CGO");
    const hitsAfterFirst = state.hits;
    clock += 90;
    const staleWhileRevalidate = await getBoard("CGO");
    assert.equal(staleWhileRevalidate.fetchedAt, first.fetchedAt);
    assert.equal(staleWhileRevalidate.refreshing, true);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const next = await getBoard("CGO");
    assert.equal(state.hits > hitsAfterFirst, true);
    assert.equal(next.departures.some((flight) => flight.flight === "CZ5746"), true);
  });
});

test("upstream failure keeps the previous board", async () => {
  await withMockUpstream(async (state) => {
    const first = await getBoard("CGO");
    clock += 50;
    state.fail = true;
    const failed = await getBoard("CGO", { force: true });
    assert.equal(failed.stale, true);
    assert.equal(failed.departures[0]?.flight, first.departures[0]?.flight);
    assert.match(failed.error ?? "", /仍显示/);
  });
});

test("the board keeps yesterday today and tomorrow and drops neighbouring dates", async () => {
  await withMockUpstream(async (state) => {
    const board = await getBoard("CGO");
    assert.deepEqual(board.dates, {
      yesterday: "2026-12-26",
      today: "2026-12-27",
      tomorrow: "2026-12-28",
    });
    for (const day of ["yesterday", "today", "tomorrow"] as const) {
      const slice = board.days[day];
      assert.equal(slice.date, board.dates[day]);
      assert.equal(slice.departures.every((flight) => flight.localDate === slice.date), true);
      assert.equal(slice.arrivals.every((flight) => flight.localDate === slice.date), true);
      assert.equal(slice.departures.some((flight) => flight.scheduledLabel === "00:00"), true);
      assert.equal(slice.departures.some((flight) => flight.scheduledLabel === "23:59"), true);
      assert.equal(slice.departures.some((flight) => flight.flight === "OLD1"), false);
      assert.equal(slice.departures.some((flight) => flight.flight === "CZ6000"), false);
    }
    assert.equal(board.days.today.departures.some((flight) => flight.flight === "CZ5000" && flight.actualLabel === "00:04"), true);
    const requested = state.urls.map((item) => new URL(item, "http://127.0.0.1").searchParams.get("ts"));
    assert.equal(requested.includes(avionioWallTs("2026-12-26")), true);
    assert.equal(requested.includes(avionioWallTs("2026-12-27")), true);
    assert.equal(requested.includes(avionioWallTs("2026-12-28")), true);
    assert.equal(requested.includes(avionioWallTs("2026-12-25")), false);
    assert.equal(requested.includes(avionioWallTs("2026-12-29")), false);
  });
});

test("a short upstream day is filled from later hour anchors when those flights exist", async () => {
  await withMockUpstream(async (state) => {
    state.shortTomorrow = true;
    const board = await getBoard("CGO");
    const flights = board.days.tomorrow.departures.map((flight) => flight.flight);
    assert.equal(flights.includes("CF257"), true);
    assert.equal(flights.includes("CZ5888"), true);
    assert.equal(board.days.tomorrow.departures.every((flight) => flight.localDate === "2026-12-28"), true);
  });
});

test("pagination stitches later pages and drops duplicate rows", async () => {
  await withMockUpstream(async () => {
    const board = await getBoard("CGO");
    const flights = board.days.today.departures.map((flight) => flight.flight);
    assert.equal(flights.filter((flight) => flight === "CZ5746").length, 1);
    assert.equal(flights.includes("MU5101"), true);
    assert.equal(flights.includes("CZ5999"), true);
  });
});
