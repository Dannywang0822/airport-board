import assert from "node:assert/strict";
import test from "node:test";
import {
  airportOptionLabel,
  airportProseLabel,
  airportRouteLabel,
  airportRouteLine,
  chineseAirportName,
  counterpartName,
} from "./airports";

test("listed airports show the short Chinese name with the IATA code", () => {
  assert.equal(chineseAirportName("cgo"), "郑州新郑");
  assert.equal(airportOptionLabel("CGO"), "郑州新郑 CGO");
  assert.equal(airportProseLabel("SHA"), "上海虹桥（SHA）");
  assert.equal(airportRouteLabel("CAN"), "CAN 广州白云");
  assert.equal(airportRouteLine("CGO", "SHA"), "CGO 郑州新郑 → SHA 上海虹桥");
  assert.equal(airportRouteLine("HUZ", "CGO"), "HUZ 惠州平潭 → CGO 郑州新郑");
});

test("foreign names come only from the checked page list", () => {
  assert.equal(airportOptionLabel("MXP"), "米兰马尔彭萨 MXP");
  assert.equal(airportProseLabel("NRT"), "东京成田（NRT）");
  assert.equal(airportRouteLabel("ICN"), "ICN 首尔仁川");
  assert.equal(counterpartName("LHR"), "伦敦希思罗");
  assert.equal(counterpartName("TPE"), "台北桃园");
});

test("an unverified airport stays as the code and does not invent a Chinese name", () => {
  assert.equal(chineseAirportName("ZZZ"), null);
  assert.equal(airportOptionLabel("ZZZ"), "ZZZ");
  assert.equal(airportProseLabel("zzz"), "ZZZ");
  assert.equal(airportRouteLabel("ZZZ"), "ZZZ");
  assert.equal(airportRouteLine("CGO", "ZZZ"), "CGO 郑州新郑 → ZZZ");
  assert.equal(counterpartName("ZZZ"), "");
});
