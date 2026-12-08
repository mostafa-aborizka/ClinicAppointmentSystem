import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import prisma from "../src/config/prisma.js";
import app from "../src/app.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

const prefix = "integration-test-admin-";
const testPassword = "password123";

async function createUser(role) {
  const passwordHash = await bcrypt.hash(testPassword, 12);

  return prisma.user.create({
    data: {
      name: `Admin Test ${role}`,
      email: `${prefix}${randomUUID()}@example.com`,
      passwordHash,
      role,
    },
  });
}

function token(user) {
  return jwt.sign(
    { sub: String(user.id), role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );
}

function auth(method, path, user) {
  return request(app)
    [method](path)
    .set("Authorization", `Bearer ${token(user)}`);
}

after(async () => {
  await prisma.user.deleteMany({
    where: {
      email: { startsWith: prefix },
    },
  });

  await prisma.$disconnect();
});

test("admin staff endpoint enforces authentication and authorization", async () => {
  const path = "/api/admin/staff";

  const unauthenticatedResponse = await request(app).post(path).send({});

  assert.equal(unauthenticatedResponse.status, 401);

  for (const role of ["PATIENT", "DOCTOR", "RECEPTIONIST"]) {
    const user = await createUser(role);

    const response = await auth("post", path, user).send({
      name: "Test Staff",
      email: `${prefix}${randomUUID()}@example.com`,
      password: testPassword,
      role: "DOCTOR",
    });

    assert.equal(response.status, 403, `${role} should receive 403`);
  }
});

test("admin can create doctor and receptionist accounts", async () => {
  const admin = await createUser("ADMIN");

  for (const role of ["DOCTOR", "RECEPTIONIST"]) {
    const email = `${prefix}${randomUUID()}@example.com`;

    const response = await auth("post", "/api/admin/staff", admin).send({
      name: `Test ${role}`,
      email,
      password: testPassword,
      role,
    });

    assert.equal(response.status, 201);
    assert.equal(response.body.status, "success");
    assert.equal(response.body.data.email, email);
    assert.equal(response.body.data.role, role);
    assert.equal("passwordHash" in response.body.data, false);

    const createdUser = await prisma.user.findUnique({
      where: { email },
    });

    assert.ok(createdUser);
    assert.equal(createdUser.role, role);
    assert.notEqual(createdUser.passwordHash, testPassword);
    assert.equal(
      await bcrypt.compare(testPassword, createdUser.passwordHash),
      true,
    );
  }
});

test("admin staff creation validates input", async () => {
  const admin = await createUser("ADMIN");
  const path = "/api/admin/staff";

  const validBody = {
    name: "Test Staff",
    email: `${prefix}${randomUUID()}@example.com`,
    password: testPassword,
    role: "DOCTOR",
  };

  const invalidCases = [
    {
      name: "missing name",
      body: { ...validBody, name: "" },
    },
    {
      name: "missing email",
      body: { ...validBody, email: "" },
    },
    {
      name: "missing password",
      body: { ...validBody, password: "" },
    },
    {
      name: "invalid email",
      body: { ...validBody, email: "invalid-email" },
    },
    {
      name: "short password",
      body: { ...validBody, password: "1234567" },
    },
    {
      name: "invalid role",
      body: { ...validBody, role: "PATIENT" },
    },
    {
      name: "admin role",
      body: { ...validBody, role: "ADMIN" },
    },
  ];

  for (const testCase of invalidCases) {
    const response = await auth("post", path, admin).send(testCase.body);

    assert.equal(response.status, 400, `${testCase.name} should return 400`);
  }
});

test("admin cannot create staff with an existing email", async () => {
  const admin = await createUser("ADMIN");
  const existingUser = await createUser("DOCTOR");

  const response = await auth("post", "/api/admin/staff", admin).send({
    name: "Another Doctor",
    email: existingUser.email,
    password: testPassword,
    role: "DOCTOR",
  });

  assert.equal(response.status, 409);
  assert.equal(response.body.status, "error");
  assert.equal(
    response.body.message,
    "An account with this email already exists",
  );

  const unchangedUser = await prisma.user.findUnique({
    where: { id: existingUser.id },
  });

  assert.equal(unchangedUser.role, "DOCTOR");
  assert.equal(unchangedUser.name, existingUser.name);
});

test("admin staff creation rejects invalid field types", async () => {
  const admin = await createUser("ADMIN");
  const path = "/api/admin/staff";

  const validBody = {
    name: "Test Staff",
    email: `${prefix}${randomUUID()}@example.com`,
    password: testPassword,
    role: "DOCTOR",
  };

  const invalidCases = [
    { name: "name is a number", body: { ...validBody, name: 123 } },
    { name: "email is an object", body: { ...validBody, email: {} } },
    {
      name: "password is a number",
      body: { ...validBody, password: 12345678 },
    },
    { name: "role is an array", body: { ...validBody, role: ["DOCTOR"] } },
  ];

  for (const testCase of invalidCases) {
    const response = await auth("post", path, admin).send(testCase.body);

    assert.equal(response.status, 400, `${testCase.name} should return 400`);
  }
});
