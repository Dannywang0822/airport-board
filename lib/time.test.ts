import assert from "node:assert/strict";
import test from "node:test";
import {
  addCalendarDays,
  avionioWallTs,
  calendarDate,
  dayEndMs,
  dayStartMs,
  instantOnCalendarDay,
  threeDayDates,
} from "./time";

test("Beijing calendar days roll at 16:00 UTC", () => {
  assert.equal(calendarDate(new Date("2026-12-26T15:59:59.000Z"), 28800), "2026-12-26");
  assert.equal(calendarDate(new Date("2026-12-26T16:00:00.000Z"), 28800), "2026-12-27");
  assert.deepEqual(threeDayDates(new Date("2026-12-27T07:00:00.000Z")), {
    yesterday: "2026-12-26",
    today: "2026-12-27",
    tomorrow: "2026-12-28",
  });
  assert.deepEqual(threeDayDates(new Date("2026-12-31T16:00:00.000Z")), {
    yesterday: "2026-12-31",
    today: "2027-01-01",
    tomorrow: "2027-01-02",
  });
});

test("each Beijing day covers 00:00 through 23:59 and excludes the neighbour", () => {
  const start = dayStartMs("2026-12-27", 28800);
  const end = dayEndMs("2026-12-27", 28800);
  assert.equal(new Date(start).toISOString(), "2026-12-26T16:00:00.000Z");
  assert.equal(instantOnCalendarDay("2026-12-27T00:00:00+08:00", "2026-12-27", 28800), true);
  assert.equal(instantOnCalendarDay("2026-12-27T23:59:00+08:00", "2026-12-27", 28800), true);
  assert.equal(instantOnCalendarDay("2026-12-26T23:59:00+08:00", "2026-12-27", 28800), false);
  assert.equal(instantOnCalendarDay("2026-12-28T00:00:00+08:00", "2026-12-27", 28800), false);
  assert.equal(end - start, 24 * 60 * 60 * 1000 - 1);
  assert.equal(addCalendarDays("2026-12-31", 1), "2027-01-01");
});

test("Avionio ts uses the local wall clock encoded as UTC", () => {
  assert.equal(avionioWallTs("2026-12-27", "00:00"), "1798329600000");
  assert.equal(avionioWallTs("2026-12-26", "00:00"), "1798243200000");
  assert.equal(avionioWallTs("2026-12-28", "00:00"), "1798416000000");
});
