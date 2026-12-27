import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  configureBoardForTests,
  getBoard,
  resetBoardStateForTests,
} from "./board-service";

const PAGE = `
<div id="tt-local-time" data-offset="28800">Local time: <span>16:09:47</span></div>
<div id="tt-date" data-value="2026-12-04"></div>
<table><tbody>
  <tr class="tt-row ">
    <td class="tt-t">16:00</td>
    <td class="tt-d">04 Dec</td>
    <td class="tt-i">CAN</td>
    <td class="tt-ap">Guangzhou</td>
    <td class="tt-f"><a href="/en/flight/cz-5746">CZ5746</a></td>
    <td class="tt-al">China Southern Airlines</td>
    <td class="tt-s">Estimated 16:16</td>
  </tr>
</tbody></table>
<a class="next-flights" href="/en/airport/cgo/departures" data-ts="1796400000000" data-page="1"></a>
`;

const EMPTY = `
<div id="tt-local-time" data-offset="28800">Local time: <span>16:09:47</span></div>
<div id="tt-date" data-value="2026-12-04"></div>
<table><tbody></tbody></table>
`;

type MockState = {
  hits: number;
  fail: boolean;
  delayMs: number;
};

async function withMockUpstream(run: (state: MockState) => Promise<void>): Promise<void> {
  const state: MockState = { hits: 0, fail: false, delayMs: 0 };
  const server = http.createServer((request, response) => {
    state.hits += 1;
    const finish = () => {
      if (state.fail) {
        response.statusCode = 503;
        response.end("unavailable");
        return;
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const page = url.searchParams.get("page");
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(page ? EMPTY : PAGE);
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
  process.env.BOARD_PAGE_LIMIT = "1";
  process.env.BOARD_DETAIL_LIMIT = "0";
  process.env.BOARD_UPSTREAM_DELAY_MS = "0";
  resetBoardStateForTests();
  configureBoardForTests({
    refreshMs: 80,
    forceCooldownMs: 40,
    background: false,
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
    assert.equal(first.departures[0]?.flight, "CZ5746");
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

    await new Promise((resolve) => setTimeout(resolve, 50));
    const forced = await getBoard("CGO", { force: true });
    assert.equal(forced.refreshLimited, false);
    assert.equal(state.hits > hitsAfterFirst, true);
  });
});

test("expired cache returns the last board immediately and refreshes in the background", async () => {
  await withMockUpstream(async (state) => {
    const first = await getBoard("CGO");
    const hitsAfterFirst = state.hits;
    await new Promise((resolve) => setTimeout(resolve, 90));
    const staleWhileRevalidate = await getBoard("CGO");
    assert.equal(staleWhileRevalidate.fetchedAt, first.fetchedAt);
    assert.equal(staleWhileRevalidate.refreshing, true);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const next = await getBoard("CGO");
    assert.equal(state.hits > hitsAfterFirst, true);
    assert.equal(next.departures[0]?.flight, "CZ5746");
  });
});

test("upstream failure keeps the previous board", async () => {
  await withMockUpstream(async (state) => {
    const first = await getBoard("CGO");
    await new Promise((resolve) => setTimeout(resolve, 50));
    state.fail = true;
    const failed = await getBoard("CGO", { force: true });
    assert.equal(failed.stale, true);
    assert.equal(failed.departures[0]?.flight, first.departures[0]?.flight);
    assert.match(failed.error ?? "", /仍显示/);
  });
});
