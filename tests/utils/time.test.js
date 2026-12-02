import test from "node:test";
import assert from "node:assert/strict";
import { timeToMinutes } from "../../src/utils/time.js";
import { minutesToTime } from "../../src/utils/time.js";

test("minutesToTime should return midnight for 0 minutes", () => {
  assert.equal(minutesToTime(0), "00:00");
});

test("minutesToTime should convert 30 minutes", () => {
  assert.equal(minutesToTime(30), "00:30");
});

test("minutesToTime should convert 60 minutes", () => {
  assert.equal(minutesToTime(60), "01:00");
});

test("minutesToTime should convert 90 minutes", () => {
  assert.equal(minutesToTime(90), "01:30");
});

test("minutesToTime should convert 540 minutes", () => {
  assert.equal(minutesToTime(540), "09:00");
});

test("minutesToTime should convert 720 minutes", () => {
  assert.equal(minutesToTime(720), "12:00");
});

test("minutesToTime should convert 1439 minutes", () => {
  assert.equal(minutesToTime(1439), "23:59");
});

test("timeToMinutes should return 0 for midnight", () => {
  assert.equal(timeToMinutes("00:00"), 0);
});

test("timeTominutes should return total minutes passed since midnight", () => {
  assert.equal(timeToMinutes("01:30"), 90);
});

test("timeTominutes should return total minutes passed since midnight", () => {
  assert.equal(timeToMinutes("09:45"), 585);
});

test("timeTominutes should return total minutes passed since midnight", () => {
  assert.equal(timeToMinutes("12:00"), 720);
});

test("timeTominutes should return total minutes passed since midnight", () => {
  assert.equal(timeToMinutes("23:59"), 1439);
});
