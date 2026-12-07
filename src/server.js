import "dotenv/config";
import app from "./app.js";
import prisma from "./config/prisma.js";
import { env } from "./config/env.js";

const server = app.listen(env.port, () => {
  console.log(`Server running on port ${env.port}`);
});

const shutdown = signal => {
  console.log(`${signal} received. Starting graceful shutdown...`);

  server.close(async () => {
    try {
      await prisma.$disconnect();
      console.log("Database disconnected successfully.");
      process.exit(0);
    } catch (error) {
      console.error("Error disconnecting from database:", error);
      process.exit(1);
    }
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
