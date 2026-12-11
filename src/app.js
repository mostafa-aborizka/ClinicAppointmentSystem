import express from "express";
import { env } from "./config/env.js";
import prisma from "./config/prisma.js";
import cors from "cors";
import helmet from "helmet";
import { apiLimiter, authLimiter } from "./middleware/rateLimiters.js";
import adminRoute from "./routes/admin.js";
import doctorsRoute from "./routes/doctors.js";
import schedulesRoute from "./routes/schedules.js";
import slotsRoute from "./routes/slots.js";
import authRoute from "./routes/auth.js";
import appointmentsRoute from "./routes/appointments.js";
import authMiddleware from "./middleware/authMiddleware.js";
import authorize from "./middleware/authorize.js";
import rescheduleRequestsRoute from "./routes/rescheduleRequests.js";
import doctorAppointmentsRoute from "./routes/doctorAppointments.js";
import receptionistAppointmentsRoute from "./routes/receptionistAppointments.js";
import checkInRoute from "./routes/checkIn.js";
import consultationRoute from "./routes/consultations.js";
import appointmentReviewRoute from "./routes/appointmentReview.js";
import docsRouter from "./docs/docsRouter.js";

const app = express();
app.use(docsRouter);
app.use(helmet());
app.use(
  cors({
    origin: env.clientOrigin,
  }),
);
app.use(express.json());
app.use("/api/auth", authLimiter);
app.use("/api", apiLimiter);
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "success",
    message: "API is running",
  });
});
app.get("/health/db", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    res.status(200).json({
      status: "success",
      message: "Database connection is healthy",
    });
  } catch (error) {
    console.error("Database health check failed", error);

    res.status(503).json({
      status: "error",
      message: "Database connection failed",
    });
  }
});
app.use("/api/admin", authMiddleware, authorize("ADMIN"), adminRoute);
app.use("/api/doctors", doctorsRoute, schedulesRoute, slotsRoute);
app.use("/api/auth", authRoute);
app.use(
  "/api/reschedule-requests",
  authMiddleware,
  authorize("DOCTOR", "RECEPTIONIST"),
  rescheduleRequestsRoute,
);
const appointmentApi = express.Router();
appointmentApi.use(authMiddleware);
appointmentApi.use(appointmentsRoute);
appointmentApi.use(checkInRoute);
appointmentApi.use(appointmentReviewRoute);
appointmentApi.use(consultationRoute);
app.use("/api/appointments", appointmentApi);

app.use(
  "/api/doctors",
  authMiddleware,
  authorize("DOCTOR"),
  doctorAppointmentsRoute,
);
app.use(
  "/api/receptionist",
  authMiddleware,
  authorize("RECEPTIONIST"),
  receptionistAppointmentsRoute,
);
app.use(
  "/api/patients",
  authMiddleware,
  authorize("PATIENT"),
  consultationRoute,
);

export default app;
