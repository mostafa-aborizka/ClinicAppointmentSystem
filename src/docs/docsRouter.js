import express from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

export const openApiSpec = parse(
  readFileSync(new URL("./openapi.yaml", import.meta.url), "utf8"),
);

const router = express.Router();

// Swagger UI needs inline scripts and styles, which helmet's default
// Content-Security-Policy blocks. Relax it for the docs routes only;
// the rest of the API keeps the full helmet defaults.
router.use(helmet({ contentSecurityPolicy: false }));

router.get("/api-docs.json", (req, res) => {
  res.json(openApiSpec);
});

router.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(openApiSpec, {
    customSiteTitle: "Clinic Appointment System API",
    swaggerOptions: { persistAuthorization: true },
  }),
);

export default router;
