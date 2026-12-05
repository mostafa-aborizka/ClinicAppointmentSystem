import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import prisma from "../src/config/prisma.js";
import app from "../src/app.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

const testPassword = "password123";

after(async () => {
  await prisma.user.deleteMany({
    where: {
      email: {
        startsWith: "integration-test-auth-",
      },
    },
  });

  await prisma.$disconnect();
});
async function createTestUser(role = "PATIENT") {
  const passwordHash = await bcrypt.hash(testPassword, 12);

  return prisma.user.create({
    data: {
      name: `Integration Test ${role}`,
      email: `integration-test-auth-${randomUUID()}@example.com`,
      passwordHash,
      role,
    },
  });
}

async function registerTestPatient() {
  const email = `integration-test-auth-${randomUUID()}@example.com`;
  const response = await request(app).post("/api/auth/register").send({
    name: "Login Test Patient",
    email,
    password: testPassword,
  });

  assert.equal(response.status, 201);

  return email;
}

function createToken(user, overrides = {}) {
  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
      ...overrides,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );
}

// Registration

test("should register a patient successfully", async () => {
  const email = `integration-test-${randomUUID()}@example.com`;

  const response = await request(app).post("/api/auth/register").send({
    name: "Test Patient",
    email,
    password: testPassword,
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.user.email, email);
  assert.equal(response.body.user.role, "PATIENT");
  assert.equal(response.body.user.passwordHash, undefined);

  const user = await prisma.user.findUnique({
    where: { email },
  });

  assert.ok(user);
  assert.notEqual(user.passwordHash, testPassword);
});

test("should reject an invalid email", async () => {
  const response = await request(app).post("/api/auth/register").send({
    name: "Test Patient",
    email: "invalid-email",
    password: testPassword,
  });

  assert.equal(response.status, 400);
});

test("should reject a password shorter than 8 characters", async () => {
  const response = await request(app)
    .post("/api/auth/register")
    .send({
      name: "Test Patient",
      email: `integration-test-${randomUUID()}@example.com`,
      password: "short",
    });

  assert.equal(response.status, 400);
});

test("should reject duplicate email registration", async () => {
  const email = `integration-test-${randomUUID()}@example.com`;

  const firstResponse = await request(app).post("/api/auth/register").send({
    name: "Test Patient",
    email,
    password: testPassword,
  });

  assert.equal(firstResponse.status, 201);

  const secondResponse = await request(app).post("/api/auth/register").send({
    name: "Another Patient",
    email,
    password: testPassword,
  });

  assert.equal(secondResponse.status, 409);
});

// Login

test("should log in a patient with valid credentials", async () => {
  const email = await registerTestPatient();

  const response = await request(app).post("/api/auth/login").send({
    email,
    password: testPassword,
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "success");
  assert.ok(response.body.data.token);
});

test("should reject an incorrect password", async () => {
  const email = await registerTestPatient();

  const response = await request(app).post("/api/auth/login").send({
    email,
    password: "wrongpassword",
  });

  assert.equal(response.status, 401);
});

test("should reject login for a nonexistent email", async () => {
  const response = await request(app)
    .post("/api/auth/login")
    .send({
      email: `integration-test-${randomUUID()}@example.com`,
      password: testPassword,
    });

  assert.equal(response.status, 401);
});

test("should return a valid JWT containing the user's identity and role", async () => {
  const email = await registerTestPatient();

  const response = await request(app).post("/api/auth/login").send({
    email,
    password: testPassword,
  });

  assert.equal(response.status, 200);

  const decoded = jwt.verify(response.body.data.token, process.env.JWT_SECRET);

  const user = await prisma.user.findUnique({
    where: { email },
  });

  assert.equal(decoded.sub, String(user.id));
  assert.equal(decoded.role, "PATIENT");
});

// Authentication middleware

test("should reject a request without an authorization token", async () => {
  const response = await request(app).get("/api/appointments");

  assert.equal(response.status, 401);
});

test("should reject a malformed token", async () => {
  const response = await request(app)
    .get("/api/appointments")
    .set("Authorization", "Bearer invalid-token");

  assert.equal(response.status, 401);
});

test("should reject an expired token", async () => {
  const user = await createTestUser();

  const token = jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
    },
    process.env.JWT_SECRET,
    { expiresIn: "-1s" },
  );

  const response = await request(app)
    .get("/api/appointments")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 401);
});

test("should allow a request with a valid patient token", async () => {
  const patient = await createTestUser();

  const token = createToken(patient);

  const response = await request(app)
    .get("/api/appointments")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "success");
  assert.ok(Array.isArray(response.body.data));
});

test("should reject a token containing an invalid role", async () => {
  const user = await createTestUser();

  const token = createToken(user, { role: "INVALID_ROLE" });

  const response = await request(app)
    .get("/api/appointments")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 401);
});

test("should reject a token containing an invalid subject", async () => {
  const token = jwt.sign(
    {
      sub: "not-a-valid-id",
      role: "PATIENT",
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );

  const response = await request(app)
    .get("/api/appointments")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 401);
});

// Authorization middleware

test("should forbid a patient from accessing a doctor-only route", async () => {
  const patient = await createTestUser();

  const token = createToken(patient);

  const response = await request(app)
    .get("/api/doctors/me/appointments?date=2026-12-05")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 403);
});

test("should allow a doctor to access a doctor-only route", async () => {
  const doctor = await createTestUser("DOCTOR");

  const token = createToken(doctor);

  const response = await request(app)
    .get("/api/doctors/me/appointments?date=2026-12-05")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 200);
});

test("should allow a receptionist to access a receptionist-only route", async () => {
  const receptionist = await createTestUser("RECEPTIONIST");

  const token = createToken(receptionist);

  const response = await request(app)
    .get("/api/receptionist/appointments?date=2026-12-05")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 200);
});

test("should forbid a receptionist from accessing a doctor-only route", async () => {
  const receptionist = await createTestUser("RECEPTIONIST");

  const token = createToken(receptionist);

  const response = await request(app)
    .get("/api/doctors/me/appointments?date=2026-12-05")
    .set("Authorization", `Bearer ${token}`);

  assert.equal(response.status, 403);
});
