import test, { after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import prisma from "../src/config/prisma.js";
import app from "../src/app.js";
import jwt from "jsonwebtoken";

after(async () => {
  await prisma.user.deleteMany({
    where: {
      email: {
        startsWith: "integration-test-",
      },
    },
  });

  await prisma.$disconnect();
});

test("POST /api/auth/register should register a patient", async () => {
  const response = await request(app).post("/api/auth/register").send({
    name: "Integration Test Patient",
    email: "integration-test-patient@example.com",
    password: "password123",
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.user.name, "Integration Test Patient");
  assert.equal(
    response.body.user.email,
    "integration-test-patient@example.com",
  );
  assert.equal(response.body.user.role, "PATIENT");

  const user = await prisma.user.findUnique({
    where: {
      email: "integration-test-patient@example.com",
    },
  });

  assert.ok(user);
  assert.notEqual(user.passwordHash, "password123");
});

test("POST /api/auth/register should reject an invalid email", async () => {
  const response = await request(app).post("/api/auth/register").send({
    name: "Integration Test Patient",
    email: "invalid-email",
    password: "password123",
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Invalid email address");
});

test("POST /api/auth/register should reject a short password", async () => {
  const response = await request(app).post("/api/auth/register").send({
    name: "Integration Test Patient",
    email: "integration-test-short@example.com",
    password: "123",
  });

  assert.equal(response.status, 400);
  assert.equal(response.body.message, "Password must be at least 8 characters");
});

test("POST /api/auth/register should reject an existing email", async () => {
  const email = "integration-test-duplicate@example.com";

  await request(app).post("/api/auth/register").send({
    name: "First Patient",
    email,
    password: "password123",
  });

  const response = await request(app).post("/api/auth/register").send({
    name: "Second Patient",
    email,
    password: "password456",
  });

  assert.equal(response.status, 409);
  assert.equal(
    response.body.message,
    "An account with this email address already exists.",
  );
});

async function createTestUser() {
  const response = await request(app).post("/api/auth/register").send({
    name: "Login Test Patient",
    email: "integration-test-login@example.com",
    password: "password123",
  });

  assert.equal(response.status, 201);
}

test("POST /api/auth/login should return a JWT for valid credentials", async () => {
  await createTestUser();

  const response = await request(app).post("/api/auth/login").send({
    email: "integration-test-login@example.com",
    password: "password123",
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "success");
  assert.equal(typeof response.body.data.token, "string");
  assert.ok(response.body.data.token.length > 0);
});

test("POST /api/auth/login should reject an incorrect password", async () => {
  const response = await request(app).post("/api/auth/login").send({
    email: "integration-test-login@example.com",
    password: "wrongpassword",
  });

  assert.equal(response.status, 401);
  assert.equal(response.body.message, "Wrong email or password");
});

test("POST /api/auth/login should reject a nonexistent email", async () => {
  const response = await request(app).post("/api/auth/login").send({
    email: "integration-test-nonexistent@example.com",
    password: "password123",
  });

  assert.equal(response.status, 401);
  assert.equal(response.body.message, "Wrong email or password");
});

test("POST /api/auth/login should return a JWT with the correct payload", async () => {
  const response = await request(app).post("/api/auth/login").send({
    email: "integration-test-login@example.com",
    password: "password123",
  });

  const decoded = jwt.verify(response.body.data.token, process.env.JWT_SECRET);

  const user = await prisma.user.findUnique({
    where: {
      email: "integration-test-login@example.com",
    },
  });

  assert.equal(decoded.sub, String(user.id));
  assert.equal(decoded.role, "PATIENT");
});
