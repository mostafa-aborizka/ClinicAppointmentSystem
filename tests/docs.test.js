import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import SwaggerParser from "@apidevtools/swagger-parser";
import docsRouter, { openApiSpec } from "../src/docs/docsRouter.js";

// A mini app is used on purpose: the docs do not need the database.
const app = express();
app.use(docsRouter);

describe("API documentation", () => {
  it("is a valid OpenAPI document", async () => {
    await SwaggerParser.validate(structuredClone(openApiSpec));
  });

  it("serves the raw spec as JSON", async () => {
    const res = await request(app).get("/api-docs.json");
    assert.equal(res.status, 200);
    assert.equal(res.body.openapi, openApiSpec.openapi);
    assert.ok(res.body.paths["/api/auth/login"]);
  });

  it("serves Swagger UI", async () => {
    const res = await request(app).get("/api-docs/");
    assert.equal(res.status, 200);
    assert.match(res.text, /swagger-ui/);
  });

  it("documents every operation with a summary and responses", () => {
    for (const [path, item] of Object.entries(openApiSpec.paths)) {
      for (const [method, op] of Object.entries(item)) {
        assert.ok(op.summary, `${method} ${path} needs a summary`);
        assert.ok(op.responses, `${method} ${path} needs responses`);
      }
    }
  });
});
