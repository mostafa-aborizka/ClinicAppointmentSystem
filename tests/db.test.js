import test from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/prisma.js";

test("should connect to the test database", async () => {
  const result = await prisma.$queryRaw`SELECT current_database() AS name`;

  assert.equal(result[0].name, "clinic-test");
});

test("close Prisma connection", async () => {
  await prisma.$disconnect();
});
