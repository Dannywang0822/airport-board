import assert from "node:assert/strict";
import test from "node:test";
import { parseFlightFacts, parseTimetable } from "./avionio";
import { rowsToFlights } from "./flights";
import { delayMinutes, isOperationalDelay, zoneLabel } from "./time";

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
    <td class="tt-al">China Southern Airlines <span class="tt-child-count" title="Codeshare flights">1</span></td>
    <td class="tt-s">Estimated 16:16</td>
  </tr>
  <tr class="tt-row tt-child">
    <td class="tt-t">16:00</td>
    <td class="tt-d">04 Dec</td>
    <td class="tt-i">CAN</td>
    <td class="tt-ap">Guangzhou</td>
    <td class="tt-f"><a href="/en/flight/mu-1234">MU1234</a></td>
    <td class="tt-al">China Eastern</td>
    <td class="tt-s">Estimated 16:16</td>
  </tr>
  <tr class="tt-row">
    <td class="tt-t">16:45</td>
    <td class="tt-d">04 Dec</td>
    <td class="tt-i">LZO</td>
    <td class="tt-ap">Luzhou</td>
    <td class="tt-f"><a href="/en/flight/8l-9563">8L9563</a></td>
    <td class="tt-al">Lucky Air</td>
    <td class="tt-s">Cancelled</td>
  </tr>
  <tr class="tt-row">
    <td class="tt-t">14:55</td>
    <td class="tt-d">04 Dec</td>
    <td class="tt-i">HGH</td>
    <td class="tt-ap">Hangzhou</td>
    <td class="tt-f"><a href="/en/flight/gj-8782">GJ8782</a></td>
    <td class="tt-al">Loong Airlines</td>
    <td class="tt-s">Departed 15:01</td>
  </tr>
  <tr class="tt-row">
    <td class="tt-t">15:40</td>
    <td class="tt-d">04 Dec</td>
    <td class="tt-i">SHA</td>
    <td class="tt-ap">Shanghai</td>
    <td class="tt-f"><a href="/en/flight/fm-9348">FM9348</a></td>
    <td class="tt-al">Shanghai Airlines</td>
    <td class="tt-s">Estimated 16:04</td>
  </tr>
</tbody></table>
<a class="next-flights" href="/en/airport/cgo/departures" data-ts="1796400000000" data-page="1"></a>
`;

const DETAIL = `
<div class="card details">
  <p class="color-grey">Departure</p>
  <div class="card-section card-footer">
    <div><p class="h1">2</p><p>Terminal</p></div>
    <div><p class="h1">206</p><p>Gate</p></div>
    <div><p class="h1">C</p><p>Check-in</p></div>
  </div>
</div>
<div class="card details">
  <p class="color-grey">Arrival</p>
  <div class="card-section card-footer">
    <div><p class="h1">--</p><p>Gate</p></div>
    <div><p class="h1">39</p><p>Baggage</p></div>
  </div>
</div>
`;

test("zone label for mainland China is GMT+8", () => {
  assert.equal(zoneLabel(28800), "GMT+8");
});

test("delay is 15 minutes or more, and early is not a delay", () => {
  assert.equal(delayMinutes("15:40", "16:04"), 24);
  assert.equal(isOperationalDelay("16:00", "16:14", null), false);
  assert.equal(isOperationalDelay("16:00", "16:15", null), true);
  assert.equal(isOperationalDelay("16:00", null, null), false);
  assert.equal(isOperationalDelay("23:50", "00:08", null), 18 >= 15);
});

test("codeshare child rows are dropped and departed flights stay on the full-day board", () => {
  const page = parseTimetable(PAGE);
  assert.equal(page.offsetSeconds, 28800);
  assert.equal(page.boardDate, "2026-12-04");
  assert.equal(page.nextPage, 1);
  assert.deepEqual(page.rows.map((row) => row.flight), ["CZ5746", "8L9563", "GJ8782", "FM9348"]);
  assert.equal(page.rows[0].airline, "China Southern Airlines");
  const flights = rowsToFlights({
    rows: page.rows,
    direction: "departures",
    airport: "CGO",
    boardDate: page.boardDate,
    offsetSeconds: page.offsetSeconds,
    nameFor: (iata) => iata,
  });
  assert.deepEqual(flights.map((flight) => flight.flight), ["GJ8782", "FM9348", "CZ5746", "8L9563"]);
  const late = flights.find((flight) => flight.flight === "FM9348");
  assert.equal(late?.delayed, true);
  assert.equal(late?.statusLabel, "延误");
  assert.equal(late?.origin, "CGO");
  assert.equal(late?.destination, "SHA");
  assert.equal(late?.scheduledLabel, "15:40");
  assert.equal(late?.estimatedLabel, "16:04");
  assert.equal(late?.zoneLabel, "GMT+8");
  const slight = flights.find((flight) => flight.flight === "CZ5746");
  assert.equal(slight?.delayed, true);
  assert.equal(flights.find((flight) => flight.flight === "8L9563")?.cancelled, true);
  assert.equal(flights.some((flight) => flight.flight === "MU1234"), false);
  const departed = flights.find((flight) => flight.flight === "GJ8782");
  assert.equal(departed?.actualLabel, "15:01");
  assert.equal(departed?.statusLabel, "准点");
  assert.equal(departed?.localDate, "2026-12-04");
});

test("flight detail keeps real gate and belt and ignores placeholders", () => {
  const facts = parseFlightFacts(DETAIL);
  assert.equal(facts.departure.gate, "206");
  assert.equal(facts.departure.terminal, "2");
  assert.equal(facts.arrival.gate, null);
  assert.equal(facts.arrival.belt, "39");
});
