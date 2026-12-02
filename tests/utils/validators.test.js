import test from "node:test";
import assert from "node:assert/strict";
import { isValidDate, timePattern } from "../../src/utils/validators.js";

test("isValidDate should return true for a valid date", () => {
  assert.equal(isValidDate("2026-12-02"), true);
});

test("isValidDate should return true for a valid leap year date", () => {
  assert.equal(isValidDate("2024-02-29"), true);
});

test("isValidDate should return false for an invalid leap year date", () => {
  assert.equal(isValidDate("2025-02-29"), false);
});

test("isValidDate should return false for an invalid month", () => {
  assert.equal(isValidDate("2026-13-01"), false);
});

test("isValidDate should return false for an invalid day", () => {
  assert.equal(isValidDate("2024-04-31"), false);
});

test("isValidDate should return false for an invalid format", () => {
  assert.equal(isValidDate("2026/12/02"), false);
});

test("isValidDate should return false for an empty string", () => {
  assert.equal(isValidDate(""), false);
});

test("isValidDate should return false for a wrong data type", () => {
  assert.equal(isValidDate(123), false);
});

test("timePattern should return true for a valid time", () => {
  assert.equal(timePattern.test("09:30"), true);
});

test("timePattern should return true for a valid time", () => {
  assert.equal(timePattern.test("00:00"), true);
});

test("timePattern should return true for a valid time", () => {
  assert.equal(timePattern.test("23:59"), true);
});

test("timePattern should return false for an invalid time", () => {
  assert.equal(timePattern.test("24:00"), false);
});

test("timePattern should return false for an invalid time", () => {
  assert.equal(timePattern.test("12:60"), false);
});

test("timePattern should return false for an invalid time format", () => {
  assert.equal(timePattern.test("9:30"), false);
});

test("timePattern should return false for an invalid time format", () => {
  assert.equal(timePattern.test("09:30 PM"), false);
});

test("timePattern should return false for an invalid time format", () => {
  assert.equal(timePattern.test("abc"), false);
});
